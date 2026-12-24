'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/field';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import type { StaffRef } from '@/lib/types';
import { useMonthLabel } from './parts';

/**
 * İzindeki teknisyenin o ayki bekleyen bakımlarını başka teknisyene toplu devret. Asansör kartındaki kalıcı teknisyen
 * değişmez; yalnızca o ayın listesi devralana geçer.
 */
export function ReassignButton({ period, defaultFrom }: { period: string; defaultFrom?: string }) {
  const t = useTranslations('hr.reassign');
  const tc = useTranslations('common');
  const month = useMonthLabel();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(defaultFrom ?? '');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const staff = useQuery({
    queryKey: ['on-call', 'staff'],
    queryFn: () => api<(StaffRef & { onLeave: boolean })[]>('/on-call/staff'),
    enabled: open,
    staleTime: 60_000,
  });
  // 24.12.2026 denetim (ekran-masaustu-saha-12): "Kime" listesinde yalnız saha personeli; ofis çalışanına bakım devredilmez.
  // Saha bilgisi alınamazsa (izin yok) liste eskisi gibi herkesi gösterir.
  const options = useQuery({
    queryKey: ['staff-options', 'field-flags'],
    queryFn: () => api<(StaffRef & { field?: boolean })[]>('/elevators/staff-options').catch(() => [] as (StaffRef & { field?: boolean })[]),
    enabled: open,
    staleTime: 60_000,
  });
  const fieldIds = options.data?.length ? new Set(options.data.filter((s) => s.field).map((s) => s.id)) : null;
  const isField = (id: string) => !fieldIds || fieldIds.has(id);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<{ moved: number }>('/maintenance/reassign', {
        fromUserId: from,
        toUserId: to,
        period,
      });
      toast.success(t('done', { count: r.moved }));
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['maintenance'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const option = (s: StaffRef & { onLeave: boolean }) => (
    <option key={s.id} value={s.id}>
      {fullName(s)}
      {s.onLeave ? ` (${t('onLeave')})` : ''}
    </option>
  );
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <ArrowRightLeft className="size-4" aria-hidden />
        {t('button')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        icon={<ArrowRightLeft />}
        title={t('title', { month: month(period) })}
        description={t('hint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} disabled={!from || !to || from === to} onClick={submit}>
              {t('submit')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('from')}>
            {(id) => (
              <Select id={id} value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">—</option>
                {[...(staff.data ?? [])].filter((x) => isField(x.id)).sort((a, b) => Number(b.onLeave) - Number(a.onLeave)).map(option)}
                {fieldIds && (staff.data ?? []).some((x) => !isField(x.id)) && (
                  <optgroup label={t('otherStaff')}>{(staff.data ?? []).filter((x) => !isField(x.id)).map(option)}</optgroup>
                )}
              </Select>
            )}
          </Field>
          <Field label={t('to')}>
            {(id) => (
              <Select id={id} value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">—</option>
                {(staff.data ?? []).filter((s) => s.id !== from && !s.onLeave && isField(s.id)).map(option)}
              </Select>
            )}
          </Field>
        </div>
      </Dialog>
    </>
  );
}
