'use client';
import { activePostponement, type FaultStatus, type RunState } from '@artlift/shared';
import { CalendarClock, Moon, PackageSearch, Repeat, Siren, Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { todayIstanbul, usePostponeDate } from './postpone-dialog';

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

/** Ek istekler 1: arızada fiyat veya müşteri onayı bekleyen parça talebi var. */
export function AwaitingPartsBadge({ label }: { label?: string }) {
  const t = useTranslations('faults.flag');
  return (
    <Badge tone="warning" className="gap-1">
      <PackageSearch className="size-3.5" aria-hidden />
      {label ?? t('awaitingParts')}
    </Badge>
  );
}

/** 23.12.2026: "Ertelendi: 27 Ara" (açık, sahaya gidilmemiş ve ertelenen gün gelmemiş/bugün). */
export function PostponedBadge({ f }: { f: { status?: FaultStatus; trapped: boolean; postponedUntil?: string | null } }) {
  const t = useTranslations('faults.flag');
  const fmt = usePostponeDate();
  const day = f.status ? activePostponement({ status: f.status, trapped: f.trapped, postponedUntil: f.postponedUntil }, todayIstanbul()) : null;
  if (!day) return null;
  return (
    <Badge tone="brand" className="gap-1 font-semibold">
      <span data-testid="fault-postponed" className="inline-flex items-center gap-1">
        <CalendarClock className="size-3.5" aria-hidden />
        {t('postponed', { date: fmt.short(day) })}
      </span>
    </Badge>
  );
}

/** Mahsur kalma, mesai dışı, tekrarlayan arıza, parça onayı ve erteleme işaretleri. */
export function FaultFlags({ f }: { f: { trapped: boolean; urgent?: boolean; outOfHours: boolean; recentCount?: number; awaitingParts?: boolean; status?: FaultStatus; postponedUntil?: string | null } }) {
  const t = useTranslations('faults.flag');
  return (
    <span className="flex flex-wrap gap-1">
      {f.trapped && (
        <Badge tone="danger" className="gap-1 font-semibold">
          <Siren className="size-3.5" aria-hidden />
          {t('trapped')}
        </Badge>
      )}
      {f.urgent && !f.trapped && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && (
        <Badge tone="warning" className="gap-1 font-semibold">
          <Zap className="size-3.5" aria-hidden />
          {t('urgent')}
        </Badge>
      )}
      {f.outOfHours && (
        <Badge className="gap-1">
          <Moon className="size-3.5" aria-hidden />
          {t('outOfHours')}
        </Badge>
      )}
      <PostponedBadge f={f} />
      {f.awaitingParts && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && <AwaitingPartsBadge />}
      {!!f.recentCount && (
        <Badge tone="warning" className="gap-1">
          <Repeat className="size-3.5" aria-hidden />
          {t('recurring', { count: f.recentCount })}
        </Badge>
      )}
    </span>
  );
}
