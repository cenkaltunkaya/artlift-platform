'use client';
import { addDays } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Repeat } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';

type Staff = { id: string; firstName: string; lastName: string };

/** Sıralı personel listesiyle haftaları dönüşümlü doldurur. */
export function RotationDialog({ open, onOpenChange, current, staff }: { open: boolean; onOpenChange: (v: boolean) => void; current: string; staff: Staff[] }) {
  const t = useTranslations('onCall.rotate');
  const tc = useTranslations('common');
  const f = useFormatter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [startWeek, setStartWeek] = useState(addDays(current, 7));
  const [weeks, setWeeks] = useState('12');
  const [order, setOrder] = useState<string[]>([]);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const byId = new Map(staff.map((s) => [s.id, s]));
  const starts = Array.from({ length: 27 }, (_, i) => addDays(current, 7 * i));
  const n = Number(weeks);
  const valid = order.length > 0 && Number.isInteger(n) && n >= 1 && n <= 52;

  const toggle = (id: string, on: boolean) => setOrder((o) => (on ? [...o, id] : o.filter((x) => x !== id)));
  const move = (i: number, d: -1 | 1) =>
    setOrder((o) => {
      const next = [...o];
      [next[i], next[i + d]] = [next[i + d]!, next[i]!];
      return next;
    });

  const save = async () => {
    setBusy(true);
    try {
      const r = await post<{ created: number; updated: number; skipped: number }>('/on-call/rotate', { startWeek, weeks: n, userIds: order, overwrite });
      toast.success(t('done', { filled: r.created + r.updated, skipped: r.skipped }));
      void qc.invalidateQueries({ queryKey: ['on-call'] });
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<Repeat />}
      size="md"
      title={t('title')}
      description={t('description')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!valid} onClick={save}>
            {t('submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('startWeek')}>
            {(id) => (
              <Select id={id} value={startWeek} onChange={(e) => setStartWeek(e.target.value)}>
                {starts.map((w) => (
                  <option key={w} value={w}>
                    {f.dateTime(new Date(`${w}T00:00:00Z`), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('weeks')} hint={t('weeksHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={52} inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />}
          </Field>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t('people')}</legend>
          <p className="mb-2 text-[0.8125rem] text-muted">{t('peopleHint')}</p>
          <ul className="max-h-48 overflow-y-auto rounded-lg border border-line p-2">
            {staff.map((s) => (
              <li key={s.id} className="px-1 py-1">
                <Checkbox label={fullName(s)} checked={order.includes(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} />
              </li>
            ))}
          </ul>
        </fieldset>

        {order.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">{t('order')}</p>
            <ol className="flex flex-col divide-y divide-line rounded-lg border border-line">
              {order.map((id, i) => (
                <li key={id} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                  <span className="w-5 text-muted tabular-nums">{i + 1}.</span>
                  <span className="flex-1">{byId.get(id) ? fullName(byId.get(id)!) : id}</span>
                  <Button size="sm" variant="ghost" aria-label={t('up')} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={t('down')} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ol>
          </div>
        )}

        <Checkbox label={t('overwrite')} checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
      </div>
    </Dialog>
  );
}
