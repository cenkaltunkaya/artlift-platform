'use client';
import { addDays, monthGrid } from '@artlift/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';

type Props = {
  /** Seçili gün ('YYYY-MM-DD') ya da boş. */
  value: string | null;
  onChange: (day: string) => void;
  /** Bugün (Türkiye günü, sunucu saatine göre); takvimde işaretlenir. */
  today: string;
  /** Seçilebilen ilk / son gün (iki uç dahil). Dışındakiler soluk ve seçilemez. */
  min?: string;
  max?: string;
  /**
   * true: oklu tek ay yerine aylar alt alta kayar (iOS düzeni; 23.12.2026 erteleme). `min`'in ayından `max`'ın ayına
   * kadar (max yoksa 3 ay) gösterilir; gün başlıkları kaydırılan kutunun üstünde sabit (sticky) durur.
   */
  scroll?: boolean;
  className?: string;
};

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const monthOf = (d: string) => d.slice(0, 7);
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

/**
 * Ay görünümlü gün seçici (23.12.2026, arıza erteleme; yeniden kullanılabilir). Pazartesi ile başlar (`monthGrid`),
 * bugün çerçeveli, seçilen gün marka renginde dolu daire; aralık dışı günler soluk ve seçilemez. Önceki/sonraki ay
 * okları; klavyede ok tuşları gün/hafta, PageUp/PageDown ay değiştirir, Enter/Boşluk seçer. Dokunma hedefi 44 px.
 */
export function DateCalendar({ value, onChange, today, min, max, scroll = false, className }: Props) {
  const t = useTranslations('dateCalendar');
  const f = useFormatter();
  const [month, setMonth] = useState(() => monthOf(value ?? min ?? today));
  const [focus, setFocus] = useState<string>(() => value ?? min ?? today);
  const gridRef = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);

  // Dışarıdan (hızlı seçim) değişen gün görünür aya getirilir.
  useEffect(() => {
    if (value) {
      if (!scroll) setMonth(monthOf(value));
      setFocus(value);
    }
  }, [value, scroll]);

  const grid = useMemo(() => monthGrid(month), [month]);
  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max);
  const canPrev = !min || shiftMonth(month, -1) >= monthOf(min);
  const canNext = !max || shiftMonth(month, 1) <= monthOf(max);
  const months = useMemo(() => {
    if (!scroll) return [month];
    const first = monthOf(min ?? today);
    const last = max ? monthOf(max) : shiftMonth(first, 2);
    const out: string[] = [];
    for (let m = first; m <= last && out.length < 24; m = shiftMonth(m, 1)) out.push(m);
    return out;
  }, [scroll, month, min, max, today]);
  const weekdays = grid.weeks[0]!.map((d) => ({ short: f.dateTime(utc(d), { weekday: scroll ? 'narrow' : 'short', timeZone: 'UTC' }), long: f.dateTime(utc(d), { weekday: 'long', timeZone: 'UTC' }) }));
  const title = f.dateTime(utc(`${month}-01`), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  // Odak klavyeyle taşındıysa yeni güne geçer (fareyle/parmakla seçimde odak zorlanmaz).
  useEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus, month]);

  const moveFocus = (to: string) => {
    let d = to;
    if (min && d < min) d = min;
    if (max && d > max) d = max;
    keyboard.current = true;
    setFocus(d);
    if (!scroll && monthOf(d) !== month) setMonth(monthOf(d));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    if (e.key in step) {
      e.preventDefault();
      const n = step[e.key]!;
      moveFocus(addDays(focus, rtl && Math.abs(n) === 1 ? -n : n));
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const target = `${shiftMonth(monthOf(focus), e.key === 'PageUp' ? -1 : 1)}-${focus.slice(8)}`;
      // 31'i olmayan ayda ayın son günü.
      const [y, m] = target.split('-').map(Number) as [number, number];
      const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      moveFocus(target > last ? last : target);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const wd = (utc(focus).getUTCDay() + 6) % 7;
      moveFocus(addDays(focus, e.key === 'Home' ? -wd : 6 - wd));
    }
  };
  // Odaklanabilir tek gün: odaktaki gün görünen aydaysa o, değilse ayın seçilebilen ilk günü.
  const tabDay = scroll
    ? allowed(focus)
      ? focus
      : (min ?? today)
    : monthOf(focus) === month && allowed(focus)
      ? focus
      : (grid.weeks.flat().find((d) => monthOf(d) === month && allowed(d)) ?? null);

  const dayCell = (m: string, d: string) => {
    const inMonth = monthOf(d) === m;
    const ok = allowed(d);
    const selected = d === value;
    const isToday = d === today;
    return (
      <div role="gridcell" key={d} aria-selected={selected} className="flex items-center justify-center py-0.5">
        {inMonth ? (
          <button
            type="button"
            data-day={d}
            disabled={!ok}
            tabIndex={d === tabDay ? 0 : -1}
            aria-pressed={selected}
            aria-current={isToday ? 'date' : undefined}
            aria-label={`${f.dateTime(utc(d), { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'UTC' })}${isToday ? ` (${t('today')})` : ''}`}
            onClick={() => {
              setFocus(d);
              onChange(d);
            }}
            className={cn(
              'flex size-11 items-center justify-center rounded-full text-[15px] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
              selected
                ? 'bg-brand font-semibold text-on-brand shadow-sm'
                : ok
                  ? 'text-ink hover:bg-brand-soft hover:text-brand'
                  : 'cursor-not-allowed text-muted/45',
              isToday && !selected && 'font-semibold text-brand ring-[1.5px] ring-brand ring-inset',
            )}
          >
            {Number(d.slice(8))}
          </button>
        ) : (
          <span aria-hidden className="size-11" />
        )}
      </div>
    );
  };
  const weekdayRow = (cls?: string) => (
    <div role="row" className={cn('grid grid-cols-7 text-center text-xs font-medium text-muted', cls)}>
      {weekdays.map((w, i) => (
        <span key={i} role="columnheader" aria-label={w.long} className="py-1.5">
          {w.short}
        </span>
      ))}
    </div>
  );

  if (scroll) {
    return (
      <div className={cn('select-none', className)} data-testid="date-calendar" role="grid" aria-label={t('label')} ref={gridRef} onKeyDown={onKey}>
        {weekdayRow('sticky top-0 z-10 border-b border-line bg-surface')}
        {months.map((m) => {
          const g = monthGrid(m);
          return (
            <div role="rowgroup" key={m} data-month={m} aria-label={f.dateTime(utc(`${m}-01`), { month: 'long', year: 'numeric', timeZone: 'UTC' })}>
              <p aria-hidden className="px-3 pt-4 pb-1.5 text-[15px] font-semibold text-ink capitalize">
                {f.dateTime(utc(`${m}-01`), { month: 'short', year: 'numeric', timeZone: 'UTC' })}
              </p>
              {/* Bugünden önce biten haftalar gösterilmez (iOS'taki gibi bu haftadan başlar). */}
              {g.weeks.filter((week) => week[6]! >= today).map((week) => (
                <div role="row" key={week[0]} className="grid grid-cols-7">
                  {week.map((d) => dayCell(m, d))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className={cn('select-none', className)} data-testid="date-calendar">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setMonth(shiftMonth(month, -1))}
          disabled={!canPrev}
          aria-label={t('prevMonth')}
          className="flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-canvas disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
        </button>
        <p className="text-[15px] font-semibold text-ink capitalize" aria-live="polite">
          {title}
        </p>
        <button
          type="button"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={!canNext}
          aria-label={t('nextMonth')}
          className="flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-canvas disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
        </button>
      </div>
      <div role="grid" aria-label={`${t('label')}: ${title}`} ref={gridRef} onKeyDown={onKey}>
        {weekdayRow()}
        {grid.weeks.map((week) => (
          <div role="row" key={week[0]} className="grid grid-cols-7">
            {week.map((d) => dayCell(month, d))}
          </div>
        ))}
      </div>
    </div>
  );
}
