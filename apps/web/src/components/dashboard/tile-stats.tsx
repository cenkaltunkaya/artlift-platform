'use client';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { FaultRow } from '@/lib/faults';
import type { QuoteStats } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Page } from '@/lib/types';

export type FaultPage = Page<FaultRow> & { counts: { OPEN: number; ASSIGNED: number; IN_PROGRESS: number; TRAPPED?: number } };
export type MaintenancePage = Page<unknown> & { counts: { PLANNED: number; IN_PROGRESS: number; COMPLETED: number }; when?: { OVERDUE: number } };

const STALE = 60_000;

/** İçinde bulunulan ay, Türkiye saatiyle (YYYY-MM). */
export function currentPeriod() {
  const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', timeZone: 'Europe/Istanbul' }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
}

type Q = { isError: boolean; data: unknown; isFetching: boolean };
/** Veri hiç alınamadı (deneme de sürmüyor): sayı yerinde "…" değil "—" gösterilir (gorsel-01). */
export const deadQuery = (q: Q) => q.isError && q.data === undefined && !q.isFetching;

export type TileStat = { key: 'openFaults' | 'maintenance' | 'overdueMaintenance' | 'awaitingQuotes'; href: string; value: string | number; tone: 'danger' | 'success' | 'warning'; alert: boolean; progress?: number; failed: boolean };

/**
 * Ana sayfanın dört özet sayısı (açık arıza, bu ay yapılan bakım, geciken bakım, cevap bekleyen teklif). Bilgisayar ve
 * tablette karşılama kutusunun içinde (HeroStats), telefonda sayı kutuları olarak gösterilir; ikisi aynı sorguları
 * paylaşır (istek iki kez gitmez). Her sayı yalnız kişinin o birimi görme yetkisi varsa yüklenir.
 */
export function useTileStats() {
  const can = useCan();
  const period = currentPeriod();
  const seeFaults = can('fault.read');
  const seeMaintenance = can('maintenance.read');
  const seeQuotes = can('quote.read');
  // Yalnız sayılar ve ilk 5 satır gerekir (mimari-10).
  const faults = useQuery({ queryKey: ['dashboard', 'faults'], queryFn: () => api<FaultPage>('/faults?tab=open&limit=5'), enabled: seeFaults, staleTime: STALE });
  const maintenance = useQuery({
    queryKey: ['dashboard', 'maintenance', period],
    queryFn: () => api<MaintenancePage>(`/maintenance?period=${period}&limit=1`),
    enabled: seeMaintenance,
    staleTime: STALE,
  });
  const quoteStats = useQuery({ queryKey: ['quotes', 'stats'], queryFn: () => api<QuoteStats>('/quotes/stats'), enabled: seeQuotes, staleTime: STALE });

  const pending = (q: Q) => (deadQuery(q) ? '—' : '…');
  const fc = faults.data?.counts;
  const mc = maintenance.data?.counts;
  const mTotal = mc ? mc.PLANNED + mc.IN_PROGRESS + mc.COMPLETED : 0;
  const mPct = mc && mTotal ? Math.round((mc.COMPLETED / mTotal) * 100) : 0;
  const overdueMaintenance = maintenance.data ? (maintenance.data.when?.OVERDUE ?? 0) : undefined;
  const stats: TileStat[] = [
    ...(seeFaults ? [{ key: 'openFaults' as const, href: '/faults', value: fc ? fc.OPEN + fc.ASSIGNED + fc.IN_PROGRESS : pending(faults), tone: fc?.TRAPPED ? ('danger' as const) : ('warning' as const), alert: !!fc?.OPEN, failed: deadQuery(faults) }] : []),
    ...(seeMaintenance
      ? [
          { key: 'maintenance' as const, href: '/maintenance', value: mc ? `${mc.COMPLETED}/${mTotal}` : pending(maintenance), tone: 'success' as const, alert: false, progress: mc && mTotal > 0 ? mPct : undefined, failed: deadQuery(maintenance) },
          { key: 'overdueMaintenance' as const, href: '/maintenance?when=OVERDUE', value: overdueMaintenance ?? pending(maintenance), tone: 'danger' as const, alert: !!overdueMaintenance, failed: deadQuery(maintenance) },
        ]
      : []),
    ...(seeQuotes ? [{ key: 'awaitingQuotes' as const, href: '/quotes?view=awaiting', value: quoteStats.data ? (quoteStats.data.byStatus.SENT ?? 0) : pending(quoteStats), tone: 'warning' as const, alert: false, failed: deadQuery(quoteStats) }] : []),
  ];
  return { faults, maintenance, quoteStats, period, stats, mc, mTotal, mPct };
}

const dot = { danger: 'bg-danger', success: 'bg-success', warning: 'bg-warning' } as const;

/**
 * Karşılama kutusunun içindeki dört özet sayı (denetim 24.12.2026, gorsel-09): bilgisayar ve tablette sayılar ayrı bir
 * kutu sırası yerine koyu bandın içinde durur; "Dikkat isteyenler" ilk ekranda görünür. Dokununca ilgili liste açılır.
 */
export function HeroStats({ className }: { className?: string }) {
  const t = useTranslations('dashboard.overview');
  const tc = useTranslations('common');
  const { stats } = useTileStats();
  if (!stats.length) return null;
  return (
    <ul data-testid="hero-stats" className={cn('flex flex-wrap gap-2', className)}>
      {stats.map((s) => {
        const hot = s.tone === 'danger' && s.alert;
        return (
          <li key={s.key}>
            <Link
              href={s.href}
              title={s.failed ? tc('loadError.short') : undefined}
              className={cn(
                'inline-flex h-9 items-center gap-2.5 rounded-lg px-3 ring-1 transition-colors ring-inset',
                hot ? 'bg-danger/25 text-white ring-danger/60 hover:bg-danger/35' : 'bg-white/[0.06] text-white ring-white/10 hover:bg-white/12',
              )}
            >
              <span className="text-base leading-none font-semibold tabular-nums">{s.value}</span>
              <span className="flex items-center gap-1.5 text-[0.8125rem] leading-tight whitespace-nowrap text-white/70">
                <span aria-hidden className={cn('size-2 shrink-0 rounded-full', dot[s.tone])} />
                {t(`tile.${s.key}`)}
              </span>
              {s.progress !== undefined && (
                <span aria-hidden className="block h-1.5 w-12 overflow-hidden rounded-full bg-white/15">
                  <span className="block h-full rounded-full bg-success" style={{ inlineSize: `${s.progress}%` }} />
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
