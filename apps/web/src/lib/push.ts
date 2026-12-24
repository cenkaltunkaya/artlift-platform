'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api, post } from './api';
import type { PushConfig } from './messages';
import { SW_URL } from './offline';
import { isStandalone } from './standalone';

/**
 * Tarayıcı anlık bildirimi (web push): service worker kaydı, izin, abonelik.
 * Durumlar:
 * - unsupported: tarayıcı desteklemiyor
 * - ios-install: iPhone/iPad'de ana ekrana eklenmeden push çalışmaz (iOS 16.4+)
 * - not-configured: sunucuda anlık bildirim ayarlı değil
 * - denied: kullanıcı izni reddetti (tarayıcı ayarından açılmalı)
 * - off / on
 */
export type PushState = 'loading' | 'unsupported' | 'ios-install' | 'not-configured' | 'denied' | 'off' | 'on';

export const isIos = () =>
  typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1));

export { isStandalone };

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64: string) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function currentSubscription() {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await post('/me/push/subscriptions', { endpoint: j.endpoint, keys: j.keys, userAgent: navigator.userAgent.slice(0, 300) });
}

export const pushConfigKey = ['me', 'push'] as const;

/** Çıkışta bildirimi açık olan kişi: aynı kişi yeniden girince bildirim kendiliğinden geri açılır. */
const WANTED_KEY = 'artlift.push.wanted';

/**
 * Çıkışta bu cihazın bildirim kaydı kaldırılır (denetim 24.12.2026, web-kod-18): çıkış yapılmış telefona ya da ortak
 * bilgisayara o kişinin arıza/tahsilat bildirimleri müşteri adlarıyla gelmeye devam etmesin. Oturum kapanmadan ÖNCE çağrılır.
 */
export async function removePushOnLogout(userId: string): Promise<void> {
  try {
    const sub = await currentSubscription();
    if (!sub) return;
    try {
      localStorage.setItem(WANTED_KEY, userId);
    } catch {
      /* depolama kapalı: yeniden girişte elle açılır */
    }
    await post('/me/push/subscriptions/remove', { endpoint: sub.endpoint }).catch(() => undefined);
    // Sunucuya ulaşılamasa da cihazdaki kayıt silinir: gönderim adresi geçersizleşir, bildirim gelmez.
    await sub.unsubscribe();
  } catch {
    /* bildirim desteklenmiyor ya da kayıt okunamadı */
  }
}

/**
 * Her uygulama açılışında sessiz eşitleme (web-kod-19): tarayıcı bildirim kaydını kendiliğinden yenilemişse yeni
 * adres sunucuya yazılır; çıkışta kaldırılan kayıt, aynı kişi yeniden girince (izin duruyorsa) geri açılır.
 * Kullanıcıdan izin İSTEMEZ; izin yoksa hiçbir şey yapmaz.
 */
export async function syncPushOnOpen(userId: string): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted') return;
    let sub = await currentSubscription();
    let wanted: string | null = null;
    try {
      wanted = localStorage.getItem(WANTED_KEY);
    } catch {
      /* depolama kapalı */
    }
    if (!sub && wanted === userId) {
      const cfg = await api<PushConfig>('/me/push');
      if (!cfg.configured || !cfg.publicKey) return;
      const reg = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
      await navigator.serviceWorker.ready;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.publicKey) });
    }
    if (!sub) return;
    await save(sub);
    try {
      localStorage.removeItem(WANTED_KEY);
    } catch {
      /* depolama kapalı */
    }
  } catch {
    /* sessiz: bildirim ayarı Profil > Bildirimler'den elle de eşitlenir */
  }
}

/** Bu cihazın anlık bildirim durumu ve aç/kapa işlemleri. */
export function usePush(enabled = true) {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: pushConfigKey, queryFn: () => api<PushConfig>('/me/push'), enabled, staleTime: 60_000 });
  const [local, setLocal] = useState<'loading' | 'none' | 'subscribed'>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void currentSubscription()
      .then(async (sub) => {
        if (!alive) return;
        setLocal(sub ? 'subscribed' : 'none');
        // Aboneliği sunucuyla eşitle (son görülme; sunucuda iptal edildiyse yeniden kaydolur).
        if (sub && enabled) await save(sub).catch(() => undefined);
      })
      .catch(() => alive && setLocal('none'));
    return () => {
      alive = false;
    };
  }, [enabled]);

  let state: PushState;
  if (!supported()) state = isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
  else if (!config.data || local === 'loading') state = 'loading';
  else if (!config.data.configured || !config.data.publicKey) state = 'not-configured';
  else if (Notification.permission === 'denied') state = 'denied';
  else state = local === 'subscribed' && Notification.permission === 'granted' ? 'on' : 'off';

  const enable = useCallback(async () => {
    const key = config.data?.publicKey;
    if (!key) return;
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setLocal('none');
        return;
      }
      const reg = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      await save(sub);
      setLocal('subscribed');
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: pushConfigKey });
      void qc.invalidateQueries({ queryKey: ['me', 'notification-preferences'] });
    }
  }, [config.data?.publicKey, qc]);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await post('/me/push/subscriptions/remove', { endpoint: sub.endpoint }).catch(() => undefined);
        await sub.unsubscribe();
      }
      setLocal('none');
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: pushConfigKey });
      void qc.invalidateQueries({ queryKey: ['me', 'notification-preferences'] });
    }
  }, [qc]);

  return { state, busy, enable, disable, otherDevices: Math.max(0, (config.data?.subscriptions ?? 0) - (local === 'subscribed' ? 1 : 0)) };
}
