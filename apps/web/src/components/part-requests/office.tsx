'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, PackageSearch, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, post } from '@/lib/api';
import { fullName } from '@/lib/format';
import { waitingText, type PartRequestStrip } from '@/lib/part-requests';
import { useCan } from '@/lib/session';

/**
 * Ana sayfanın en üstündeki kırmızı şerit "Sahadan acil parça talebi": fiyat bekleyen talepler; talep fiyatlanana
 * kadar kalkmaz. Tek talepte dokununca talep ekranı, birden fazlasında liste açılır. Teklif hazırlama yetkisi gerekir.
 */
export function UrgentPartsStrip() {
  const t = useTranslations('partRequests.strip');
  const tw = useTranslations('faults.duration');
  const can = useCan();
  const q = useQuery({
    queryKey: ['part-requests', 'strip'],
    queryFn: () => api<PartRequestStrip>('/fault-part-requests/strip'),
    enabled: can('quote.create'),
    refetchInterval: 30_000,
  });
  const data = q.data;
  if (!data?.count) return null;
  const line = (r: PartRequestStrip['items'][number]) =>
    t('line', {
      building: r.building.name,
      elevator: r.elevator.name,
      tech: fullName(r.requestedBy),
      wait: waitingText(r.minutesWaiting, (k, v) => tw(k, v)),
    });
  const single = data.count === 1 && data.items[0];
  return (
    <section
      aria-label={t('label')}
      className="mb-6 overflow-hidden rounded-xl bg-danger text-white shadow-sm shadow-danger/30"
    >
      <Link
        href={single ? `/part-requests/${single.id}` : '/part-requests?tab=AWAITING_PRICE'}
        className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-white/5 sm:px-5"
      >
        <span
          aria-hidden
          className="flex size-10 shrink-0 animate-pulse items-center justify-center rounded-xl bg-white/15 motion-reduce:animate-none"
        >
          <PackageSearch className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{single ? t('one') : t('many', { count: data.count })}</span>
          {single && <span className="block text-sm text-white">{line(single)}</span>}
        </span>
        <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
      </Link>
      {!single && (
        <ul className="border-t border-white/15">
          {data.items.slice(0, 3).map((r) => (
            <li key={r.id}>
              <Link
                href={`/part-requests/${r.id}`}
                className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm text-white/90 hover:bg-white/5 sm:px-5"
              >
                <span className="min-w-0 flex-1 truncate">{line(r)}</span>
                <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Notification = {
  id: string;
  type: string;
  title: string;
  data: Record<string, string | number | boolean>;
  readAt: string | null;
  createdAt: string;
};

const DISMISSED = 'artlift.pr-alert-dismissed';
const readDismissed = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(DISMISSED) ?? '[]') as string[];
  } catch {
    return [];
  }
};

/**
 * Program açıkken (hangi sayfada olunursa olunsun) yeni acil parça talebinde köşede belirgin uyarı kutusu. Zildeki
 * bildirim akışından tetiklenir (aynı sorgu); son bir saatteki okunmamış "acil parça talebi" bildirimi varken görünür.
 * Sayfa içeriğinin en üstünde tek satır durur (bandı ve kaydet çubuklarını örtmez). Kapatılan uyarı bu oturumda tekrar çıkmaz; "Talebi aç"
 * bildirimi okundu yapar.
 */
export function PartRequestAlert() {
  const t = useTranslations('partRequests.alert');
  const tAll = useTranslations();
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => setDismissed(readDismissed()), []);
  const enabled = can('quote.create');
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 30_000,
    enabled,
  });
  // Yeni talep gelince şerit ve liste de hemen yenilensin.
  // Yalnız yeni (son 1 saat) talepler kutu açar; daha eskileri zilde ve ana sayfa şeridinde durur.
  const since = Date.now() - 60 * 60_000;
  const fresh = (data?.items ?? []).filter(
    (n) =>
      n.type === 'fault.parts_requested' &&
      !n.readAt &&
      !dismissed.includes(n.id) &&
      typeof n.data?.partRequestId === 'string' &&
      new Date(n.createdAt).getTime() > since,
  );
  const latest = fresh[0];
  useEffect(() => {
    if (latest) void qc.invalidateQueries({ queryKey: ['part-requests'] });
  }, [latest?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!enabled || !latest) return null;
  const id = String(latest.data.partRequestId);
  if (pathname === `/part-requests/${id}`) return null;
  // Ana sayfada aynı talep karşılama kutusunun altındaki kırmızı kartta zaten duruyor (kim, kaç dakikadır bekliyor);
  // üstteki şerit orada ikinci kez gösterilmez (denetim 24.12.2026, gorsel-08). Diğer sayfalarda görünmeye devam eder.
  if (pathname === '/') return null;
  const dismiss = (ids: string[]) => {
    const next = [...new Set([...readDismissed(), ...ids])].slice(-50);
    try {
      sessionStorage.setItem(DISMISSED, JSON.stringify(next));
    } catch {
      /* gizli sekme: yalnızca ekranda kapanır */
    }
    setDismissed(next);
  };
  const params = Object.fromEntries(
    Object.entries(latest.data ?? {}).map(([k, v]) => [k, typeof v === 'number' ? v : String(v)]),
  );
  const text = tAll.has(latest.title) ? tAll(latest.title, params) : latest.title;
  // Sayfanın en üstünde tek satır: hiçbir düğmenin üstünü örtmez (kullanıcı denemesi 18.12: köşedeki kutu bandı kapatıyordu).
  const openIt = () => {
    void post(`/notifications/${latest.id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
    dismiss([latest.id]);
    router.push(`/part-requests/${id}`);
  };
  // İlgisiz sayfalarda (Çekler, Raporlar…) tek satırlık ince şerit: yalnız başlık + "Aç" (denetim 24.12.2026, gorsel-15).
  // Arıza ve parça talebi sayfalarında ayrıntılı hâli kalır.
  const slim = !/^\/(faults|part-requests)(\/|$)/.test(pathname);
  const title = fresh.length > 1 ? t('titleMany', { count: fresh.length }) : t('title');
  if (slim)
    return (
      <div role="alert" data-testid="part-request-alert" data-slim className="mb-3 flex min-h-8 items-center gap-2 rounded-lg border border-danger/40 bg-danger-soft ps-2.5 pe-1 print:hidden">
        <PackageSearch className="size-4 shrink-0 text-danger" aria-hidden />
        <button type="button" onClick={openIt} className="tap-44 min-w-0 flex-1 truncate text-start text-[13px]">
          <span className="font-semibold text-danger">{title}</span>
          <span className="ms-2 text-ink/80 max-sm:hidden">{text}</span>
        </button>
        <button type="button" onClick={openIt} className="tap-44 inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-danger px-2 text-xs font-medium text-white hover:opacity-90">
          {t('openShort')}
          <ChevronRight className="size-3.5 rtl:rotate-180" aria-hidden />
        </button>
        <button type="button" onClick={() => dismiss(fresh.map((n) => n.id))} aria-label={t('dismiss')} className="tap-44 flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink">
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    );
  return (
    <div role="alert" data-testid="part-request-alert" className="mb-4 flex items-center gap-3 rounded-xl border border-danger/40 bg-danger-soft py-2 ps-2 pe-1.5 sm:mb-5 print:hidden">
      <span aria-hidden className="flex size-9 shrink-0 animate-pulse items-center justify-center rounded-lg bg-danger text-white">
        <PackageSearch className="size-[18px]" />
      </span>
      <button type="button" onClick={openIt} className="min-w-0 flex-1 text-start">
        <span className="block text-sm font-semibold text-danger">{title}</span>
        <span className="block truncate text-[13px] text-ink/80">{text}</span>
      </button>
      <button type="button" onClick={openIt} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-danger px-3 text-sm font-medium text-white hover:opacity-90">
        {t('open')}
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => dismiss(fresh.map((n) => n.id))}
        aria-label={t('dismiss')}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink lg:size-9"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
