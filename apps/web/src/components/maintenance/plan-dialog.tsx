'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, UserRoundCog } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import type { StaffRef } from '@/lib/types';

export type PlanMode = 'date' | 'tech';

/** Ayın son günü (YYYY-AA-GG). */
function monthEnd(period: string) {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * Bakım planlama: seçili bekleyen bakımlara gün ver (veya günü kaldır) ya da o ay için başka teknisyene ver.
 * Gün yalnız o ayın içinden seçilebilir. Asansör kartındaki kalıcı teknisyen değişmez.
 */
export function PlanDialog({
  open,
  onOpenChange,
  mode,
  ids,
  period,
  initialDate,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  mode: PlanMode;
  ids: string[];
  period: string;
  initialDate?: string | null;
  onDone?: () => void;
}) {
  const t = useTranslations('maintenance.plan');
  const tc = useTranslations('common');
  const f = useFormatter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [date, setDate] = useState('');
  const [tech, setTech] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setDate(initialDate ?? '');
      setTech('');
    }
  }, [open, initialDate]);
  const staff = useQuery({
    queryKey: ['on-call', 'staff'],
    queryFn: () => api<(StaffRef & { onLeave: boolean })[]>('/on-call/staff'),
    enabled: open && mode === 'tech',
    staleTime: 60_000,
  });
  const min = `${period}-01`;
  const max = monthEnd(period);
  const dateOk = date >= min && date <= max;

  const send = async (body: { plannedDate?: string | null; technicianId?: string }) => {
    setBusy(true);
    try {
      const r = await post<{ updated: number; skipped: number }>('/maintenance/plan', { ids, ...body });
      toast.success(t(mode === 'date' ? (body.plannedDate ? 'doneDate' : 'doneClear') : 'doneTech', { count: r.updated }));
      if (r.skipped) toast.message(t('skipped', { count: r.skipped }));
      onOpenChange(false);
      onDone?.();
      void qc.invalidateQueries({ queryKey: ['maintenance'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const monthLabel = f.dateTime(new Date(`${period}-01T00:00:00Z`), { month: 'long', timeZone: 'UTC' });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={mode === 'date' ? <CalendarDays /> : <UserRoundCog />}
      title={t(mode === 'date' ? 'dateTitle' : 'techTitle', { count: ids.length })}
      description={t(mode === 'date' ? 'dateHint' : 'techHint', { month: monthLabel })}
      footer={
        <>
          {mode === 'date' && initialDate !== undefined && (
            <Button variant="ghost" className="me-auto" disabled={busy} onClick={() => send({ plannedDate: null })}>
              {t('clear')}
            </Button>
          )}
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          {mode === 'date' ? (
            <Button loading={busy} disabled={!dateOk} onClick={() => send({ plannedDate: date })}>
              {t('saveDate')}
            </Button>
          ) : (
            <Button loading={busy} disabled={!tech} onClick={() => send({ technicianId: tech })}>
              {t('saveTech')}
            </Button>
          )}
        </>
      }
    >
      {mode === 'date' ? (
        <div className="flex flex-col gap-3">
          <Field label={t('date')} hint={t('dateRange', { month: monthLabel })}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" min={min} max={max} value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            {quickDays(min, max).map((q) => (
              <Button key={q} size="sm" variant={date === q ? 'primary' : 'secondary'} onClick={() => setDate(q)}>
                {f.dateTime(new Date(`${q}T00:00:00Z`), { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' })}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label={t('technician')}>
            {(id) => (
              <Select id={id} value={tech} onChange={(e) => setTech(e.target.value)}>
                <option value="">—</option>
                {(staff.data ?? []).map((s) => (
                  <option key={s.id} value={s.id} disabled={s.onLeave}>
                    {fullName(s)}
                    {s.onLeave ? ` (${t('onLeave')})` : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Alert tone="brand">{t('techNote')}</Alert>
        </div>
      )}
    </Dialog>
  );
}

/** Kısa yol düğmeleri: bugünden başlayarak ayın içindeki ilk 5 iş günü (pazar hariç). */
function quickDays(min: string, max: string) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  let d = new Date(`${today > min ? today : min}T00:00:00Z`);
  const out: string[] = [];
  while (out.length < 5) {
    const s = d.toISOString().slice(0, 10);
    if (s > max) break;
    if (d.getUTCDay() !== 0) out.push(s);
    d = new Date(d.getTime() + 86_400_000);
  }
  return out;
}
