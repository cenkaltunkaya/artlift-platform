'use client';
import type { ImportantKind } from '@artlift/shared';
import { ChevronDown, ChevronRight, Clock, FileSignature, FileText, HardHat, PackageSearch, Star } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { FaultIcon, TrappedIcon } from '@/components/icons';
import { IMPORTANT_HREF, useImportant, useStar } from '@/components/important';
import { QueryPending } from '@/components/ui/load-error';
import { Card } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { HomeRow } from './home-card';

export type Attention = { key: string; tone: 'danger' | 'warning'; count: number | string; href: string };

const KIND_ICON: Record<ImportantKind, ReactNode> = { fault: <FaultIcon />, quote: <FileText />, part_request: <PackageSearch />, work_order: <HardHat />, contract: <FileSignature /> };
const STATUS_NS = { fault: 'faults.status', quote: 'quotes.status', part_request: 'partRequests.status', work_order: 'workOrders.status', contract: 'contracts.status' } as const;
/** Mesai takip kartına iner; kart kapalıysa önce açar (kişinin satırı görünsün). */
function showAttendance() {
  const box = document.getElementById('mesai');
  box?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
  const go = () => box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  requestAnimationFrame(go);
  // Üstteki bölümler o sırada yükleniyorsa kart aşağı kayar: varınca bir kez daha hizalanır.
  setTimeout(() => {
    const r = box?.getBoundingClientRect();
    if (r && r.top > window.innerHeight * 0.6) go();
  }, 900);
}

/** Arızalar ilk ekranda kalsın: fazlası "daha göster" ile açılır. */
const SHOWN = 3;

/**
 * "Önemli işler" (26.12.2026 Cenk): ana sayfanın en üstünde, bordo başlıkla. Yıldızlanan kayıtlar + kendiliğinden gelen
 * kritik uyarılar. Gösterecek bir şey yoksa kart hiç çizilmez; bir kaynak alınamadıysa bunu söylemek için çizilir.
 */
export function ImportantCard({ attention, late, sources, failed }: { attention: Attention[]; /** Mesai başladığı hâlde günü başlatmayanların adları. */ late: string[]; sources: Parameters<typeof QueryPending>[0]['queries']; failed: boolean }) {
  const t = useTranslations('dashboard.overview.attention');
  const tk = useTranslations('important');
  const ts = useTranslations();
  const marks = useImportant();
  const star = useStar();
  const [open, setOpen] = useState(false);
  const items = marks.data ?? [];
  const markFailed = marks.isError && !marks.data;
  if (!items.length && !attention.length && !late.length && !failed && !markFailed) return null;
  const trapped = attention.find((a) => a.key === 'trapped');
  const rest = attention.filter((a) => a !== trapped);
  return (
    <Card className="min-w-0 overflow-hidden" data-testid="attention-card">
      <div className="flex min-h-12 items-center gap-2.5 bg-home-fault px-3.5 py-2 text-white">
        <Star className="size-5 shrink-0 fill-current" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{t('title')}</h2>
      </div>
      {trapped && (
        <Link href={trapped.href} className="flex min-h-12 items-center gap-2.5 border-b border-line bg-danger-soft px-3.5 py-2 text-danger">
          <TrappedIcon className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-semibold">{t('trapped')}</span>
          <span className="text-lg font-semibold tabular-nums">{trapped.count}</span>
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
      {/* 26.12.2026 (Cenk): "mesaisini başlatmayan olursa en üstte muhakkak bildir". Dokununca Mesai takip kartına iner (oradan aranır). */}
      {late.length > 0 && (
        <button type="button" data-testid="late-staff" onClick={showAttendance} className="flex min-h-12 w-full text-start items-center gap-2.5 border-b border-line bg-danger-soft px-3.5 py-2 text-danger">
          <Clock className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-semibold">{t('late', { names: late.join(', ') })}</span>
          <ChevronDown className="size-4 shrink-0" aria-hidden />
        </button>
      )}
      {items.length > 0 && (
        <ul className="divide-y divide-line">
          {(open ? items : items.slice(0, SHOWN)).map((m) => (
            <li key={m.id} className="flex items-center pe-1">
              <HomeRow
                href={`${IMPORTANT_HREF[m.kind]}/${m.recordId}`}
                icon={KIND_ICON[m.kind]}
                title={m.title}
                sub={[tk(`kind.${m.kind}`), m.detail || m.number, ts(`${STATUS_NS[m.kind]}.${m.status}` as 'faults.status.OPEN')].join(' · ')}
              />
              <button
                type="button"
                aria-label={tk('removeNamed', { name: m.title })}
                title={tk('remove')}
                onClick={() => void star.toggle(m.kind, m.recordId)}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Star className="size-5 fill-label-yellow text-label-yellow" aria-hidden />
              </button>
            </li>
          ))}
          {items.length > SHOWN && (
            <li>
              <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-11 w-full items-center justify-center gap-1 text-sm font-medium text-brand hover:bg-canvas">
                {open ? tk('less') : tk('more', { count: items.length - SHOWN })}
                <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
              </button>
            </li>
          )}
        </ul>
      )}
      {rest.length > 0 && (
        <ul className={cn('grid grid-cols-2 gap-1.5 p-2.5 lg:grid-cols-3', items.length > 0 && 'border-t border-line')}>
          {rest.map((a) => (
            <li key={a.key} className="min-w-0 last:odd:col-span-2 lg:last:odd:col-span-1">
              <Link href={a.href} className="flex min-h-11 items-center gap-2 rounded-lg bg-canvas px-3 py-1.5 hover:bg-line/60">
                <span className={cn('text-base font-semibold tabular-nums', a.tone === 'danger' ? 'text-danger' : 'text-warning')}>{a.count}</span>
                <span className="min-w-0 flex-1 text-xs leading-tight font-medium">{t(a.key as 'approvals')}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(failed || markFailed) && <QueryPending queries={[...sources, marks]}>{null}</QueryPending>}
    </Card>
  );
}
