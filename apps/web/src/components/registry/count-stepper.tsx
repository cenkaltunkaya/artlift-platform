'use client';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/cn';

/** Küçük adet seçici (− sayı +): telefonda klavye açtırmadan 0-20 gibi küçük sayılar için. */
export function CountStepper({
  id,
  value,
  onChange,
  min = 0,
  max = 20,
  decreaseLabel,
  increaseLabel,
  describedBy,
  className,
}: {
  id?: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  decreaseLabel: string;
  increaseLabel: string;
  describedBy?: string;
  className?: string;
}) {
  const btn = 'flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink transition-colors hover:bg-canvas disabled:opacity-40';
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <button type="button" className={btn} aria-label={decreaseLabel} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus className="size-4" aria-hidden />
      </button>
      <output id={id} aria-describedby={describedBy} aria-live="polite" data-testid="count-value" className="ltr-nums min-w-10 text-center text-lg font-semibold tabular-nums">
        {value}
      </output>
      <button type="button" className={btn} aria-label={increaseLabel} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
