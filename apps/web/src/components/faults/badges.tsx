'use client';
import type { FaultStatus, RunState } from '@artlift/shared';
import { Moon, Repeat, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';

const statusTone: Record<FaultStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = {
  OPEN: 'danger',
  ASSIGNED: 'warning',
  IN_PROGRESS: 'brand',
  RESOLVED: 'success',
  CANCELLED: 'neutral',
};

export function FaultStatusBadge({ status }: { status: FaultStatus }) {
  const t = useTranslations('faults.status');
  return <Badge tone={statusTone[status]}>{t(status)}</Badge>;
}

const runTone: Record<RunState, 'success' | 'warning' | 'danger'> = { WORKING: 'success', WAITING_PARTS: 'warning', NOT_WORKING: 'danger' };

export function RunStateBadge({ state, hideWorking }: { state: RunState; hideWorking?: boolean }) {
  const t = useTranslations('faults.runState');
  if (hideWorking && state === 'WORKING') return null;
  return <Badge tone={runTone[state]}>{t(state)}</Badge>;
}

/** Mahsur kalma, mesai dışı ve tekrarlayan arıza işaretleri. */
export function FaultFlags({ f }: { f: { trapped: boolean; outOfHours: boolean; recentCount?: number } }) {
  const t = useTranslations('faults.flag');
  return (
    <span className="flex flex-wrap gap-1">
      {f.trapped && (
        <Badge tone="danger" className="gap-1 font-semibold">
          <Siren className="size-3.5" aria-hidden />
          {t('trapped')}
        </Badge>
      )}
      {f.outOfHours && (
        <Badge className="gap-1">
          <Moon className="size-3.5" aria-hidden />
          {t('outOfHours')}
        </Badge>
      )}
      {!!f.recentCount && (
        <Badge tone="warning" className="gap-1">
          <Repeat className="size-3.5" aria-hidden />
          {t('recurring', { count: f.recentCount })}
        </Badge>
      )}
    </span>
  );
}
