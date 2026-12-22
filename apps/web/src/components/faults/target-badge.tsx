'use client';
import { faultTargetStatus, splitMinutes, type FaultTargetState } from '@artlift/shared';
import { Timer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/misc';
import { serverNow } from '@/lib/server-clock';

/** Dakikada bir (dakika başında) yenilenen sunucu saati. */
export function useServerNow(intervalMs = 60_000) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(serverNow());
      timer = setTimeout(tick, intervalMs - (serverNow() % intervalMs) + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, [intervalMs]);
  return now;
}

const tone: Record<FaultTargetState, 'neutral' | 'success' | 'warning' | 'danger'> = { REMAINING: 'neutral', OVERDUE: 'danger', ON_TIME: 'success', LATE: 'warning' };

export function useTargetDuration() {
  const t = useTranslations('faults.target');
  return (m: number) => {
    const { hours, minutes } = splitMinutes(m);
    return hours === 0 ? t('min', { minutes }) : minutes === 0 ? t('hour', { hours }) : t('hourMin', { hours, minutes });
  };
}

type Props = { f: { status: string; createdAt: string; arrivedAt: string | null; targetMinutes?: number } };

/** Ar-Ge tur 8: "Kalan 12 dk" / "Gecikti 5 dk" (canlı) ya da "Hedefte vardı" / "8 dk geç vardı". */
export function FaultTargetBadge({ f }: Props) {
  const t = useTranslations('faults.target');
  const dur = useTargetDuration();
  const now = useServerNow();
  const s = faultTargetStatus(f, f.targetMinutes, now);
  if (!s) return null;
  const label = s.state === 'REMAINING' ? t('remaining', { duration: dur(s.minutes) }) : s.state === 'OVERDUE' ? t('overdue', { duration: dur(s.minutes) }) : s.state === 'ON_TIME' ? t('onTime') : t('late', { duration: dur(s.minutes) });
  return (
    <span title={t('title', { target: dur(s.targetMinutes) })} data-testid="fault-target" data-state={s.state} className="inline-flex">
      <Badge tone={tone[s.state]} className={s.state === 'OVERDUE' ? 'gap-1 font-semibold tabular-nums' : 'gap-1 tabular-nums'}>
        <Timer className="size-3.5" aria-hidden />
        {label}
      </Badge>
    </span>
  );
}
