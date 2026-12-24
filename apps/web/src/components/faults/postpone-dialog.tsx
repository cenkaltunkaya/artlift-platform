'use client';
import { istanbulDate, postponePresets, postponeRange } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarArrowUp, CalendarDays, Sofa, Sun } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { DateCalendar } from '@/components/ui/date-calendar';
import { Dialog } from '@/components/ui/dialog';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { serverNow } from '@/lib/server-clock';

const utc = (d: string) => new Date(`${d}T00:00:00Z`);

/** "27 Ara" (rozet) ve "27 Aralık Cuma" (pencere) biçimleri; gün UTC gece yarısı olarak tutulur. */
export function usePostponeDate() {
  const f = useFormatter();
  return {
    short: (d: string) => f.dateTime(utc(d), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    long: (d: string) => f.dateTime(utc(d), { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' }),
    /** "27 Ara Paz" (pencerenin üstündeki gün kutusu). */
    box: (d: string) => f.dateTime(utc(d), { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' }),
  };
}

/** Bugün (Türkiye günü, sunucu saatine göre). */
export const todayIstanbul = () => istanbulDate(new Date(serverNow()));

/**
 * 23.12.2026 (Cenk): "Arıza ertele için tarih sorulsun, popup takvim açılsın." Cenk'in iOS örneğine göre: üstte ✕ / başlık /
 * ✓, altında seçilen gün kutusu, kısayol satırları (yarın, bu hafta içinde, bu hafta sonu, gelecek hafta; ertelenmişse
 * "Tarih yok"), aşağı kayan aylar ve en altta isteğe bağlı neden. Telefonda alttan açılan sayfa, masaüstünde ortada pencere.
 * Arıza sayfası ve basılı tutma menüsü aynı pencereyi kullanır (docs/01 "Arıza erteleme").
 */
export function PostponeDialog({ faultId, current, open, onOpenChange }: { faultId: string; current?: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('faults.postpone');
  const qc = useQueryClient();
  const fmt = usePostponeDate();
  const unpostpone = useUnpostpone();
  const today = todayIstanbul();
  const postponed = !!current && current >= today;
  return (
    <DayPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      idPrefix={`postpone-${faultId}`}
      title={t('button')}
      confirmLabel={t('confirm')}
      description={t('description')}
      initial={current}
      onClear={postponed ? () => unpostpone(faultId) : undefined}
      onSave={async (day, reason) => {
        await post(`/faults/${faultId}/postpone`, { until: day, reason });
        toast.success(t('done', { date: fmt.long(day) }));
        void qc.invalidateQueries({ queryKey: ['faults'] });
      }}
    />
  );
}

/**
 * Ertele penceresinin ortak gövdesi (arıza ve şantiye; 24.12.2026). `min`/`max` verilmezse yarından 90 gün sonrasına kadar.
 * `onSave` hata fırlatırsa pencere açık kalır ve hata gösterilir. `onClear` verilirse "Tarih yok" satırı çıkar.
 */
export function DayPickerDialog({
  open,
  onOpenChange,
  idPrefix,
  title,
  confirmLabel,
  description,
  initial,
  min,
  onSave,
  onClear,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  idPrefix: string;
  title: string;
  confirmLabel: string;
  description: string;
  initial?: string | null;
  /** Seçilebilen ilk gün (varsayılan yarın); yarından önceyse yarın kullanılır. */
  min?: string;
  onSave: (day: string, reason: string) => Promise<void>;
  onClear?: () => Promise<void>;
}) {
  const t = useTranslations('faults.postpone');
  const errorText = useErrorText();
  const fmt = usePostponeDate();
  const f = useFormatter();
  const today = todayIstanbul();
  const base = postponeRange(today);
  const range = { min: min && min > base.min ? min : base.min, max: base.max };
  const presets = postponePresets(today);
  const [day, setDay] = useState<string | null>(initial && initial >= range.min && initial <= range.max ? initial : null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const weekday = (d: string) => f.dateTime(utc(d), { weekday: 'short', timeZone: 'UTC' });

  const save = async () => {
    if (!day) return;
    setBusy(true);
    try {
      await onSave(day, reason.trim());
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const clear = async () => {
    if (!onClear) return;
    setBusy(true);
    await onClear();
    setBusy(false);
    onOpenChange(false);
  };

  const rows: { key: string; day: string | null; icon: ReactNode }[] = [
    { key: 'tomorrow', day: presets.tomorrow, icon: <Sun className="text-warning" /> },
    { key: 'thisWeek', day: presets.thisWeek, icon: <CalendarDays className="text-success" /> },
    { key: 'weekend', day: presets.weekend, icon: <Sofa className="text-label-blue dark:text-info-bright" /> },
    { key: 'nextWeek', day: presets.nextWeek, icon: <CalendarArrowUp className="text-brand dark:text-brand-strong" /> },
  ];
  const rowCls = 'flex min-h-12 w-full items-center gap-3.5 px-4 text-start transition-colors sm:px-5 [&>svg]:size-5.5 [&>svg]:shrink-0';

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      confirm={{ onConfirm: () => void save(), disabled: !day, busy, label: confirmLabel, testId: 'postpone-confirm' }}
      subheader={
        <p
          className={cn('flex min-h-11 items-center rounded-xl bg-canvas px-4 text-[17px] ring-1 ring-line/70', day ? 'font-medium text-ink' : 'text-muted/80')}
          aria-live="polite"
          data-testid="postpone-selected"
        >
          {day ? fmt.box(day) : t('pickDay')}
        </p>
      }
    >
      <div role="group" aria-label={t('quick')} className="border-b border-line py-1">
        {rows.map((r) =>
          r.day && r.day >= range.min && r.day <= range.max ? (
            <button
              key={r.key}
              type="button"
              aria-pressed={day === r.day}
              data-testid={`postpone-quick-${r.key}`}
              onClick={() => setDay(r.day)}
              className={cn(rowCls, day === r.day ? 'bg-brand-soft' : 'hover:bg-canvas')}
            >
              {r.icon}
              <span className={cn('flex-1 text-[16px] font-semibold', day === r.day ? 'text-brand' : 'text-ink')}>{t(r.key)}</span>
              <span className="text-[15px] text-muted capitalize">{weekday(r.day)}</span>
            </button>
          ) : null,
        )}
        {onClear && (
          <button type="button" data-testid="postpone-clear" disabled={busy} onClick={() => void clear()} className={cn(rowCls, 'hover:bg-canvas')}>
            <Ban className="text-muted" />
            <span className="flex-1 text-[16px] font-semibold text-ink">{t('noDate')}</span>
          </button>
        )}
      </div>
      <DateCalendar scroll value={day} onChange={setDay} today={today} min={range.min} max={range.max} className="px-2 sm:px-3" />
      <div className="mt-2 border-t border-line px-4 pt-4 sm:px-5">
        <label className="sr-only" htmlFor={`${idPrefix}-reason`}>
          {t('reason')}
        </label>
        <input
          id={`${idPrefix}-reason`}
          maxLength={500}
          placeholder={t('reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onFocus={(e) => {
            const el = e.currentTarget;
            // Klavye açılınca kutu görünür alana gelsin (iOS'ta pencere küçülür).
            setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
          }}
          className="h-11 w-full rounded-xl border border-line bg-canvas px-4 text-[16px] text-ink placeholder:text-muted/80 focus:border-brand focus:outline-none"
        />
        <p className="mt-2 text-xs leading-5 text-muted">{description}</p>
      </div>
    </Dialog>
  );
}

/** Ertelemeyi kaldır (onaysız; geri alınabilir: yeniden ertelenir). */
export function useUnpostpone() {
  const t = useTranslations('faults.postpone');
  const qc = useQueryClient();
  const errorText = useErrorText();
  return async (faultId: string) => {
    try {
      await post(`/faults/${faultId}/unpostpone`);
      toast.success(t('removed'));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
}
