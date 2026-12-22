import { faultTargetStatus, splitMinutes, type FaultTargetState } from '@artlift/shared';
import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { serverNow } from '../lib/server-clock';
import { Badge } from '../ui/kit';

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

const TONE: Record<FaultTargetState, 'muted' | 'danger' | 'success' | 'warning'> = { REMAINING: 'muted', OVERDUE: 'danger', ON_TIME: 'success', LATE: 'warning' };

type Props = { f: { status: string; createdAt: string; arrivedAt: string | null; targetMinutes?: number } };

/** Ar-Ge tur 8: web'deki rozetle aynı hesap (packages/shared `faultTargetStatus`) ve aynı metinler. */
export function FaultTargetBadge({ f }: Props) {
  const t = useTranslations('faults.target');
  const now = useServerNow();
  const s = faultTargetStatus(f, f.targetMinutes, now);
  if (!s) return null;
  const dur = (m: number) => {
    const { hours, minutes } = splitMinutes(m);
    return hours === 0 ? t('min', { minutes }) : minutes === 0 ? t('hour', { hours }) : t('hourMin', { hours, minutes });
  };
  const label = s.state === 'REMAINING' ? t('remaining', { duration: dur(s.minutes) }) : s.state === 'OVERDUE' ? t('overdue', { duration: dur(s.minutes) }) : s.state === 'ON_TIME' ? t('onTime') : t('late', { duration: dur(s.minutes) });
  return <Badge tone={TONE[s.state]} label={label} />;
}
