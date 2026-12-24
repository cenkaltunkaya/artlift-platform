import NetInfo from '@react-native-community/netinfo';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import type { UpdateRequiredMeta } from './api/client';
import type { SessionState } from './auth/session';
import { APP_VERSION, PLATFORM } from './config';
import { heartbeat } from './device/device';
import { versionState, type MobileConfig } from './lib/version';
import { registerBackgroundSend, unregisterBackgroundSend } from './offline/background-task';
import type { ResendResult } from './offline/outbox';
import { SYNC_INTERVAL_MS } from './offline/sync';
import { onNotificationReceived, pushInfo, scheduleOutboxReminder, setupNotifications, type PushInfo } from './push/push';
import { initServices, setServiceListeners, type Services } from './services';
import { setBrandColor } from './ui/theme';
import { OUTBOX_REMINDER_HOURS } from '@artlift/shared';

/**
 * Uygulama durumu: oturum, çekim, güncelleme zorunluluğu, kuyruk ve saha paketi tazeleme.
 * Gönderim kuyruğu açılışta, çekim gelince, ön plana dönünce ve 15 dk'da bir boşaltılır; saha paketi de aynı anlarda
 * (ETag ile) yenilenir. 24.12.2026: çekim geri gelince ve uygulama öne gelince bekleme süresi yok sayılır (hemen
 * gönderilir); gidemeyen kayıt için sıradaki deneme anında (30 sn → 15 dk) kuyruk kendiliğinden yeniden denenir. Her bağlantıda cihaz nabzı gönderilir (bekleyen kayıt sayısı ofiste görünür).
 */

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000, networkMode: 'always' } },
});

type AppCtx = {
  services: Services;
  session: SessionState;
  online: boolean;
  update: UpdateRequiredMeta | null;
  updateAvailable: boolean;
  /** mobil-20: açılıştaki ayardan gelen mağaza adresi (isteğe bağlı güncelleme ekranındaki düğme için). */
  storeUrl: string;
  /** Kuyruk değişince artar (ekranlar yeniden okur). */
  outboxTick: number;
  /** Paket yenilenince artar. */
  packageTick: number;
  syncing: boolean;
  push: PushInfo | null;
  refreshPush: (ask: boolean) => Promise<void>;
  /** Kuyruğu hemen göndermeyi dener; bir kayıt gönderildiyse saha paketi de yenilenir (Bugün listesi güncellenir). */
  flushNow: () => Promise<void>;
  /** "Bekleyen işlemler"de tek kaydı yeniden gönderir (sıra korunur); sonucu ekranda gösterilir. */
  resendOne: (clientId: string) => Promise<ResendResult | null>;
  syncNow: () => Promise<void>;
};

/** Kendiliğinden yeniden deneme zamanlayıcısının alt sınırı (art arda istek atılmasın). */
const RETRY_TIMER_MIN_MS = 5_000;

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppProvider missing');
  return v;
}

export function AppProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [svc, setSvc] = useState<Services | null>(null);
  const [session, setSession] = useState<SessionState>({ status: 'loading' });
  const [online, setOnline] = useState(true);
  const [update, setUpdate] = useState<UpdateRequiredMeta | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [storeUrl, setStoreUrl] = useState('');
  const [outboxTick, setOutboxTick] = useState(0);
  const [packageTick, setPackageTick] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [push, setPush] = useState<PushInfo | null>(null);
  const t = useTranslations('mobile.push');
  const tAll = useTranslations();
  const pushRef = useRef<PushInfo | null>(null);

  // Firma rengi (marka-10): oturumdaki firmanın rengi uygulamanın marka rengi olur; çıkışta varsayılana döner.
  const tenantColor = session.status === 'signedIn' ? session.me.tenant.primaryColor : null;
  useEffect(() => setBrandColor(tenantColor), [tenantColor]);

  // Başlatma: servisler, sürüm denetimi, oturum.
  useEffect(() => {
    let off = () => undefined as void;
    void (async () => {
      setServiceListeners({
        onUpdateRequired: (m) => setUpdate(m),
        onOutboxChange: () => setOutboxTick((n) => n + 1),
        onWiped: () => {
          queryClient.clear();
          setPackageTick((n) => n + 1);
          setOutboxTick((n) => n + 1);
        },
      });
      const s = await initServices();
      off = s.session.subscribe(setSession);
      setSvc(s);
      s.api
        .request<MobileConfig>('/public/mobile/config', { auth: false, timeoutMs: 8_000 })
        .then((cfg) => {
          const v = versionState(APP_VERSION, cfg, PLATFORM);
          if (v.required) setUpdate({ minVersion: v.minVersion, storeUrl: v.storeUrl });
          setUpdateAvailable(v.available);
          setStoreUrl(v.storeUrl ?? '');
        })
        .catch(() => undefined);
      await s.session.restore();
    })();
    return () => off();
  }, []);

  // Çekim durumu.
  useEffect(() => {
    if (Platform.OS === 'web') {
      // Web ön izlemesi: tarayıcının bağlantı durumu (çekimsiz ekranlar burada da denenebilsin).
      const w = globalThis as unknown as { navigator?: { onLine?: boolean }; addEventListener?: (e: string, f: () => void) => void; removeEventListener?: (e: string, f: () => void) => void };
      if (!w.addEventListener) return;
      const update = () => setOnline(w.navigator?.onLine !== false);
      update();
      w.addEventListener('online', update);
      w.addEventListener('offline', update);
      return () => {
        w.removeEventListener?.('online', update);
        w.removeEventListener?.('offline', update);
      };
    }
    return NetInfo.addEventListener((st) => setOnline(st.isConnected !== false && st.isInternetReachable !== false));
  }, []);

  const signedIn = session.status === 'signedIn';
  const side = session.status === 'signedIn' ? session.side : null;
  /** Oturum son bilinen kişiyle (sunucuya ulaşılamadan) açıldı: çekim gelince kişi bilgisi tazelenir. */
  const offlineSession = session.status === 'signedIn' && session.offline;

  const beat = useCallback(async () => {
    if (!svc || !pushRef.current) return;
    const pending = await svc.outbox.pendingSummary();
    await heartbeat(svc.api, pushRef.current, pending).catch(() => undefined);
    // 12 saat hatırlatması (çekim olmasa da çalışır): en eski bekleyen kayıttan 12 saat sonra bir kez.
    const at = pending.oldestAt ? new Date(new Date(pending.oldestAt).getTime() + OUTBOX_REMINDER_HOURS * 3_600_000) : null;
    await scheduleOutboxReminder(at, t('reminderTitle'), t('reminderBody')).catch(() => undefined);
  }, [svc, t]);

  const refreshPush = useCallback(
    async (ask: boolean) => {
      const me = session.status === 'signedIn' ? session.me : null;
      const staff = me ? me.roles.some((r) => r.side === 'COMPANY') : false;
      const info = await pushInfo(ask, staff).catch(() => null);
      pushRef.current = info;
      setPush(info);
      await beat();
    },
    [beat, session],
  );

  // Gönderilen iş (bakım tamamlama, arıza kapatma…) sunucuda durumu değiştirir: paket hemen yeniden istenir (ETag'li).
  const refreshAfterSend = useCallback(
    async (sent: number) => {
      if (!svc || side !== 'field' || sent <= 0) return;
      await svc.sync.refresh().catch(() => undefined);
      setPackageTick((n) => n + 1);
    },
    [svc, side],
  );

  const flushNow = useCallback(async () => {
    if (!svc || !signedIn) return;
    const r = await svc.outbox.flush({ force: true }).catch(() => null);
    await refreshAfterSend(r?.sent ?? 0);
    await beat();
  }, [svc, signedIn, beat, refreshAfterSend]);

  const resendOne = useCallback(
    async (clientId: string) => {
      if (!svc || !signedIn) return null;
      const r = await svc.outbox.resend(clientId).catch(() => null);
      await refreshAfterSend(r?.sent ?? 0);
      await beat();
      return r;
    },
    [svc, signedIn, beat, refreshAfterSend],
  );

  const syncNow = useCallback(async () => {
    if (!svc || side !== 'field') return;
    setSyncing(true);
    try {
      await svc.sync.refresh().catch(() => undefined);
      setPackageTick((n) => n + 1);
    } finally {
      setSyncing(false);
    }
  }, [svc, side]);

  // mobil-04: giriş varken arka planda gönderim görevi kayıtlıdır; çıkışta / oturum silinince kaldırılır.
  const sessionStatus = session.status;
  useEffect(() => {
    if (sessionStatus === 'signedIn') void registerBackgroundSend();
    else if (sessionStatus === 'signedOut') void unregisterBackgroundSend();
  }, [sessionStatus]);

  // mobil-02: uygulama açıkken bildirim gelince işler hemen yenilenir (yeni atanan arıza 15 dk'yı beklemez).
  useEffect(() => {
    if (!svc || !signedIn) return;
    return onNotificationReceived(() => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void syncNow();
    });
  }, [svc, signedIn, syncNow]);

  // Giriş sonrası: bildirim kanalları + izin (saha kişisine ilk açılışta sorulur) + cihaz kaydı.
  useEffect(() => {
    if (!svc || !signedIn) return;
    void (async () => {
      await setupNotifications((cat) => {
        const key = `notificationCategories.${cat}.title`;
        return tAll.has(key as never) ? tAll(key as never) : cat;
      }).catch(() => undefined);
      await refreshPush(true);
    })();
  }, [svc, signedIn, refreshPush, tAll]);

  // Açılışta, ön plana dönünce, çekim gelince ve 15 dk'da bir: kuyruk + paket.
  // `force`: çekim geri geldi / uygulama öne geldi → artan bekleme süresi yok sayılır (kayıt hemen gider).
  const tick = useCallback(
    async (force = false) => {
      if (!svc || !signedIn) return;
      if (offlineSession) await svc.session.revalidate();
      await svc.outbox.flush({ force }).catch(() => undefined);
      if (side === 'field') {
        await svc.sync.refresh().catch(() => undefined);
        setPackageTick((n) => n + 1);
      }
      await beat();
    },
    [svc, signedIn, side, beat, offlineSession],
  );

  useEffect(() => {
    if (!signedIn) return;
    void tick();
    const id = setInterval(() => void tick(), Math.min(SYNC_INTERVAL_MS, 60_000 * 15));
    const sub = AppState.addEventListener('change', (st) => st === 'active' && void tick(true));
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [signedIn, tick]);

  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void tick(true);
    wasOnline.current = online;
  }, [online, tick]);

  // Gidemeyen kayıt: sıradaki deneme anı gelince kuyruk kendiliğinden yeniden denenir (15 dk'lık turu beklemez).
  useEffect(() => {
    if (!svc || !signedIn || !online) return;
    let dead = false;
    let id: ReturnType<typeof setTimeout> | undefined;
    void svc.outbox.nextAttemptInMs().then((ms) => {
      if (dead || ms === null) return;
      id = setTimeout(
        () =>
          void svc.outbox
            .flush()
            .then(async (r) => {
              if (r.sent > 0) {
                await refreshAfterSend(r.sent);
                await beat();
              }
            })
            .catch(() => undefined),
        Math.max(ms, RETRY_TIMER_MIN_MS) + 250,
      );
    });
    return () => {
      dead = true;
      if (id) clearTimeout(id);
    };
  }, [svc, signedIn, online, outboxTick, refreshAfterSend, beat]);

  const value = useMemo<AppCtx | null>(
    () =>
      svc
        ? { services: svc, session, online, update, updateAvailable, storeUrl, outboxTick, packageTick, syncing, push, refreshPush, flushNow, resendOne, syncNow }
        : null,
    [svc, session, online, update, updateAvailable, storeUrl, outboxTick, packageTick, syncing, push, refreshPush, flushNow, resendOne, syncNow],
  );

  return (
    <QueryClientProvider client={queryClient}>{value ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : fallback}</QueryClientProvider>
  );
}
