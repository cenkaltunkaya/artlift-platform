'use client';
import type { FaultStatus } from '@artlift/shared';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';

export const FAULT_STAGES = ['REPORTED', 'ASSIGNED', 'ON_THE_WAY', 'ON_SITE', 'RESOLVED'] as const;
export type FaultStage = (typeof FAULT_STAGES)[number];

type Progressish = { status: FaultStatus; departedAt?: string | null; arrivedAt?: string | null };

/** Arızanın müşteri gözüyle hangi adımda olduğu (kargo takibi gibi). */
export function faultStage(f: Progressish): FaultStage {
  if (f.status === 'RESOLVED') return 'RESOLVED';
  if (f.arrivedAt || f.status === 'IN_PROGRESS') return 'ON_SITE';
  if (f.departedAt) return 'ON_THE_WAY';
  if (f.status === 'ASSIGNED') return 'ASSIGNED';
  return 'REPORTED';
}

const STAGE_TONE: Record<FaultStage, string> = {
  REPORTED: 'text-danger',
  ASSIGNED: 'text-warning',
  ON_THE_WAY: 'text-brand',
  ON_SITE: 'text-brand',
  RESOLVED: 'text-success',
};

/** Kısa, sade durum yazısı: "Teknisyen yolda". */
export function FaultStageText({ fault, className }: { fault: Progressish; className?: string }) {
  const t = useTranslations('portal.stage');
  const s = faultStage(fault);
  return <span className={cn('font-medium', STAGE_TONE[s], className)}>{t(s)}</span>;
}

/** Arıza zaman çizelgesi: Bildirildi → Teknisyen görevlendirildi → Yolda → Binada → Giderildi. */
export function FaultTimeline({
  fault,
}: {
  fault: Progressish & { createdAt: string; assignedAt?: string | null; resolvedAt?: string | null; technician?: string | null; technicianPhotoUrl?: string | null };
}) {
  const t = useTranslations('portal.timeline');
  const d = useDate();
  const current = FAULT_STAGES.indexOf(faultStage(fault));
  const at: Record<FaultStage, string | null | undefined> = {
    REPORTED: fault.createdAt,
    ASSIGNED: fault.assignedAt,
    ON_THE_WAY: fault.departedAt,
    ON_SITE: fault.arrivedAt,
    RESOLVED: fault.resolvedAt,
  };
  return (
    <div className="flex flex-col gap-3">
      {/* 23.12.2026 (Cenk): müşteri gelen teknisyeni yüzünden tanısın; fotoğraf yoksa baş harfler. */}
      {fault.technician && (
        <div className="flex items-center gap-3" data-testid="fault-technician">
          <Avatar user={{ name: fault.technician, photoUrl: fault.technicianPhotoUrl }} size="xl" />
          <div className="min-w-0">
            <p className="text-[13px] text-muted">{t('technician')}</p>
            <p className="truncate text-base font-semibold text-ink">{fault.technician}</p>
          </div>
        </div>
      )}
      <ol className="flex flex-col">
        {FAULT_STAGES.map((s, i) => {
          const done = i <= current;
          const now = i === current && s !== 'RESOLVED';
          const last = i === FAULT_STAGES.length - 1;
          return (
            <li key={s} className="relative flex gap-3 pb-4 last:pb-0" aria-current={now ? 'step' : undefined}>
              {!last && <span aria-hidden className={cn('absolute start-[11px] top-6 bottom-0 w-0.5', i < current ? 'bg-brand' : 'bg-line')} />}
              <span
                aria-hidden
                className={cn(
                  'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border-2',
                  done ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface',
                  now && 'ring-4 ring-brand/20',
                  s === 'RESOLVED' && done && 'border-success bg-success',
                )}
              >
                {done && <Check className="size-3.5" strokeWidth={3} />}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className={cn('text-sm leading-5', done ? 'font-semibold text-ink' : 'text-muted')}>
                  {t(s)}
                  {s === 'ASSIGNED' && done && fault.technician ? <span className="font-normal text-muted"> · {fault.technician}</span> : null}
                </p>
                {done && at[s] && <p className="text-[13px] text-muted">{d.dateTime(at[s]!)}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
