'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api, post } from './api';
import type { PushConfig } from './messages';
import { SW_URL } from './offline';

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

export const isStandalone = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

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
