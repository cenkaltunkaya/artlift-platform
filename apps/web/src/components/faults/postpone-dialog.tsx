'use client';
import { istanbulDate, postponePresets, postponeRange } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DateCalendar } from '@/components/ui/date-calendar';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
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
  };
}

/** Bugün (Türkiye günü, sunucu saatine göre). */
export const todayIstanbul = () => istanbulDate(new Date(serverNow()));

/**
 * 23.12.2026 (Cenk): "Arıza ertele için tarih sorulsun, popup takvim açılsın." Telefonda alttan açılan sayfa, masaüstünde
 * ortada pencere (Dialog). Hızlı seçim + ay görünümlü takvim + isteğe bağlı neden. Arıza sayfası ve basılı tutma menüsü
 * aynı pencereyi kullanır (docs/01 "Arıza erteleme").
 */
export function PostponeDialog({ faultId, current, open, onOpenChange }: { faultId: string; current?: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('faults.postpone');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const fmt = usePostponeDate();
  const today = todayIstanbul();
  const range = postponeRange(today);
  const presets = postponePresets(today);
  const [day, setDay] = useState<string | null>(current && current >= range.min ? current : null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!day) return;
    setBusy(true);
    try {
      await post(`/faults/${faultId}/postpone`, { until: day, reason: reason.trim() });
      onOpenChange(false);
      toast.success(t('done', { date: fmt.long(day) }));
      void qc.invalidateQueries({ queryKey: ['faults'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={t('title')}
      description={t('description')}
      icon={<CalendarClock />}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!day} onClick={() => void save()} data-testid="postpone-confirm">
            <CalendarClock className="size-4" aria-hidden />
            {t('button')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={t('quick')} className="grid grid-cols-3 gap-2">
          {(['tomorrow', 'in3Days', 'nextWeek'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={day === presets[k]}
              onClick={() => setDay(presets[k])}
              className={cn(
                'flex min-h-12 flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-sm font-medium transition-colors',
                day === presets[k] ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink hover:border-muted/50',
              )}
            >
              {t(k)}
              <span className="text-xs font-normal text-muted">{fmt.short(presets[k])}</span>
            </button>
          ))}
        </div>
        <div className="rounded-2xl border border-line bg-surface p-2 sm:p-3">
          <DateCalendar value={day} onChange={setDay} today={today} min={range.min} max={range.max} />
        </div>
        <p className={cn('text-sm', day ? 'font-medium text-ink' : 'text-muted')} aria-live="polite" data-testid="postpone-selected">
          {day ? t('selected', { date: fmt.long(day) }) : t('pickDay')}
        </p>
        <Field label={t('reason')}>
          {(fid) => <Textarea id={fid} rows={2} maxLength={500} placeholder={t('reasonPlaceholder')} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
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
