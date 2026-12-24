'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import { dropFlash, OFFLINE_ENABLED, registerOfflineWorker, showFlash, requestPersistentStorage, warmOfflinePages } from '@/lib/offline';
import { useCan, useMe } from '@/lib/session';

/** Service worker kaydı (her sayfada, giriş ekranı dahil): internetsiz sayfa yenileme bununla çalışır. Yalnız canlı derlemede. */
export function OfflineWorker() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    void registerOfflineWorker();
  }, []);
  // Tam sayfa yüklemesinden hemen sonra: az önceki "telefonda saklandı" bildirimi yeniden gösterilir.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      // Taslak ekranı çizilsin diye kısa gecikme (bildirim alanı hazır olsun).
      const id = setTimeout(showFlash, 300);
      return () => clearTimeout(id);
    }
    dropFlash();
  }, [pathname]);
  return null;
}

/** Veri ısıtmanın tekrarı: saha listeleri çevrimiçiyken bu aralıkla telefona yenilenir. */
const DATA_WARM_MS = 10 * 60_000;
const DETAIL_LIMIT = 30;

type Row = { id: string };
const ids = (...lists: (Row[] | Row | null | undefined)[]) => [...new Set(lists.flatMap((l) => (Array.isArray(l) ? l : l ? [l] : [])).map((r) => r.id))].slice(0, DETAIL_LIMIT);

/**
 * Çevrimdışı hazırlık (personel, panel kabuğunda): saha sayfalarını ve kişinin saha verisini arka planda telefona indirir.
 * Yalnız kişinin zaten görebildiği yanıtlar saklanır (sunucu yetkiyi uygular); ofis ekranlarının verisi indirilmez.
 */
export function OfflineWarm() {
  const me = useMe();
  const can = useCan();
  const userId = me.user.id;
  const perms = {
    maintenance: can('maintenance.perform'),
    fault: can('fault.claim'),
    workOrder: can('workorder.perform'),
    inspection: can('inspection.record'),
    payment: can('payment.collect'),
  };
  const key = JSON.stringify(perms);
  useEffect(() => {
    if (!OFFLINE_ENABLED) return;
    const p = JSON.parse(key) as typeof perms;
    const field = p.maintenance || p.fault || p.workOrder || p.inspection;
    let stopped = false;
    const get = <T,>(path: string) => api<T>(path, { warm: true }).catch(() => null);
    const data = async () => {
      if (stopped || navigator.onLine === false || document.visibilityState !== 'visible') return;
      const jobs: Promise<unknown>[] = [get('/attendance/today'), get('/me/leave'), get('/me/assets'), get('/advances?limit=50'), get('/notifications')];
      if (field) jobs.push(get('/field/sync'), get('/settings/maintenance'), get('/stock/my'));
      if (p.maintenance)
        jobs.push(get<{ active: Row | null }>('/maintenance/mine?').then((r) => Promise.all(ids(r?.active).map((id) => get(`/maintenance/${id}`)))));
      if (p.fault)
        jobs.push(
          get<{ mine: Row[]; active: Row | null }>('/faults/mine').then((r) => Promise.all(ids(r?.active, r?.mine).flatMap((id) => [get(`/faults/${id}`), get(`/faults/${id}/part-requests`)]))),
        );
      if (p.workOrder) {
        jobs.push(get<{ items: Row[] }>('/work-orders?view=open&limit=100').then((r) => Promise.all(ids(r?.items).map((id) => get(`/work-orders/${id}`)))));
        jobs.push(get('/work-orders?view=all&limit=100'));
      }
      if (p.inspection) jobs.push(get('/inspections/overview?limit=200'));
      if (p.payment) jobs.push(get('/payments/mine'));
      await Promise.all(jobs);
      // Testler ve tanılama: kişinin saha verisi telefona indi.
      if (!stopped) document.documentElement.dataset.offlineData = '1';
    };
    void requestPersistentStorage();
    const run = () => void warmOfflinePages().then(() => data()).catch(() => undefined);
    run();
    const onOnline = run;
    const timer = setInterval(() => void data(), DATA_WARM_MS);
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [userId, key]);
  return null;
}
