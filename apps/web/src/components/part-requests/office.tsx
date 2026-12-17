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
          {single && <span className="block text-sm text-white/85">{line(single)}</span>}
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
 * Başlığın altında durur (alttaki kaydet çubuklarını örtmez). Kapatılan uyarı bu oturumda tekrar çıkmaz; "Talebi aç"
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
  return (
    <div
      role="alert"
      className="fixed inset-x-3 top-[4.5rem] z-40 rounded-xl border-2 border-danger bg-surface p-4 shadow-2xl shadow-danger/20 sm:inset-x-auto sm:end-6 sm:w-96 print:hidden"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-danger text-white"
        >
          <PackageSearch className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-danger">
            {fresh.length > 1 ? t('titleMany', { count: fresh.length }) : t('title')}
          </p>
          <p className="mt-0.5 text-sm">{text}</p>
        </div>
        <button
          type="button"
          onClick={() => dismiss(fresh.map((n) => n.id))}
          aria-label={t('dismiss')}
          className="-me-1 -mt-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
        >
          <X className="size-4.5" aria-hidden />
        </button>
      </div>
      <button
        type="button"
        onClick={() => {
          void post(`/notifications/${latest.id}/read`).then(() =>
            qc.invalidateQueries({ queryKey: ['notifications'] }),
          );
          dismiss([latest.id]);
          router.push(`/part-requests/${id}`);
        }}
        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-danger text-sm font-medium text-white hover:opacity-90"
      >
        {t('open')}
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
      </button>
    </div>
  );
}
