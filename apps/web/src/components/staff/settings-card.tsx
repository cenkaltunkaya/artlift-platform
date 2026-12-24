'use client';
import type { StaffSettings } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { IdCard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import { useStaffSettings } from './leave';

function NumberField({
  label,
  hint,
  value,
  onChange,
  step,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (n: number) => void;
  step?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id, d) => (
        <Input
          id={id}
          aria-describedby={d}
          type="number"
          step={step ?? '1'}
          value={Number.isFinite(value) ? value : ''}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-28!"
        />
      )}
    </Field>
  );
}

function Editor({ initial }: { initial: StaffSettings }) {
  const t = useTranslations('hr.settings');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage') || can('staff.manage');
  const [s, setS] = useState(initial);
  const [cats, setCats] = useState(initial.expense.categories.join('\n'));
  const [docDays, setDocDays] = useState(initial.documentWarnDays.join(', '));
  const [busy, setBusy] = useState(false);
  const leave = (p: Partial<StaffSettings['leave']>) => setS({ ...s, leave: { ...s.leave, ...p } });
  const att = (p: Partial<StaffSettings['attendance']>) =>
    setS({ ...s, attendance: { ...s.attendance, ...p } });
  const tier = (i: number, p: Partial<StaffSettings['leave']['tiers'][number]>) =>
    leave({ tiers: s.leave.tiers.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const save = async () => {
    setBusy(true);
    try {
      const body: StaffSettings = {
        ...s,
        expense: {
          categories: cats
            .split('\n')
            .map((c) => c.trim())
            .filter(Boolean),
        },
        documentWarnDays: docDays
          .split(/[,\s]+/)
          .filter(Boolean)
          .map(Number),
      };
      const saved = await put<StaffSettings>('/settings/staff', body);
      qc.setQueryData(['staff-settings'], saved);
      toast.success(tc('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <fieldset disabled={!editable} className="flex flex-col gap-6 p-5">
        <Alert tone="warning">{t('legalNote')}</Alert>
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">{t('leaveTitle')}</h3>
          <div className="flex flex-col gap-2">
            {s.leave.tiers.map((x, i) => (
              <div key={i} className="flex flex-wrap items-end gap-3">
                <NumberField
                  label={t('tierFrom')}
                  value={x.fromYears}
                  onChange={(n) => tier(i, { fromYears: n })}
                />
                <NumberField label={t('tierDays')} value={x.days} onChange={(n) => tier(i, { days: n })} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            <NumberField
              label={t('youngMaxAge')}
              value={s.leave.youngMaxAge}
              onChange={(n) => leave({ youngMaxAge: n })}
            />
            <NumberField
              label={t('oldMinAge')}
              value={s.leave.oldMinAge}
              onChange={(n) => leave({ oldMinAge: n })}
            />
            <NumberField
              label={t('ageMinDays')}
              value={s.leave.ageMinDays}
              onChange={(n) => leave({ ageMinDays: n })}
            />
            <NumberField
              label={t('maxConcurrent')}
              value={s.leave.maxConcurrent}
              onChange={(n) => leave({ maxConcurrent: n })}
            />
          </div>
          <Field label={t('saturday')} hint={t('saturdayHint')} className="max-w-md">
            {(id, d) => (
              <Select
                id={id}
                aria-describedby={d}
                value={s.leave.saturday}
                onChange={(e) => leave({ saturday: e.target.value as StaffSettings['leave']['saturday'] })}
              >
                {(['WORK_HOURS', 'COUNT', 'SKIP'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`saturdayOption.${k}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </section>
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">{t('attendanceTitle')}</h3>
          <p className="text-[0.8125rem] text-muted">{t('attendanceHint')}</p>
          <div className="flex flex-wrap gap-3">
            <NumberField
              label={t('weeklyHours')}
              value={s.attendance.weeklyHours}
              onChange={(n) => att({ weeklyHours: n })}
              step="0.5"
            />
            <NumberField
              label={t('dailyMaxHours')}
              value={s.attendance.dailyMaxHours}
              onChange={(n) => att({ dailyMaxHours: n })}
              step="0.5"
            />
            <NumberField
              label={t('dailyBreakMinutes')}
              value={s.attendance.dailyBreakMinutes}
              onChange={(n) => att({ dailyBreakMinutes: n })}
            />
            <NumberField
              label={t('yearlyOvertime')}
              value={s.attendance.yearlyOvertimeLimitHours}
              onChange={(n) => att({ yearlyOvertimeLimitHours: n })}
            />
            <NumberField
              label={t('overtimeWarnPercent')}
              value={s.attendance.yearlyOvertimeWarnPercent}
              onChange={(n) => att({ yearlyOvertimeWarnPercent: n })}
            />
            <NumberField
              label={t('calloutTravel')}
              value={s.attendance.calloutTravelMinutes}
              onChange={(n) => att({ calloutTravelMinutes: n })}
            />
            <NumberField
              label={t('clockSkew')}
              value={s.attendance.clockSkewMinutes}
              onChange={(n) => att({ clockSkewMinutes: n })}
            />
            <NumberField
              label={t('reminderAfter')}
              value={s.attendance.reminderHoursAfterEnd}
              onChange={(n) => att({ reminderHoursAfterEnd: n })}
              step="0.5"
            />
            <NumberField
              label={t('lockReminderDay')}
              value={s.attendance.lockReminderDay}
              onChange={(n) => att({ lockReminderDay: n })}
            />
          </div>
          {/* Mesai hatırlatmaları (19.12.2026, sahip isteği) */}
          <p className="text-[0.8125rem] text-muted">{t('remindersHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Checkbox
                label={t('startReminder')}
                checked={s.attendance.startReminder}
                onChange={(e) => att({ startReminder: e.target.checked })}
              />
              {s.attendance.startReminder && (
                <NumberField
                  label={t('startReminderMinutes')}
                  value={s.attendance.startReminderMinutes}
                  onChange={(n) => att({ startReminderMinutes: n })}
                />
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Checkbox
                label={t('endReminder')}
                checked={s.attendance.endReminder}
                onChange={(e) => att({ endReminder: e.target.checked })}
              />
              {s.attendance.endReminder && (
                <NumberField
                  label={t('endReminderMinutes')}
                  value={s.attendance.endReminderMinutes}
                  onChange={(n) => att({ endReminderMinutes: n })}
                />
              )}
            </div>
          </div>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <Field label={t('categories')} hint={t('categoriesHint')}>
            {(id, d) => (
              <Textarea
                id={id}
                aria-describedby={d}
                rows={6}
                value={cats}
                onChange={(e) => setCats(e.target.value)}
                className="text-sm"
              />
            )}
          </Field>
          <div className="flex flex-col gap-3">
            <Field label={t('documentWarnDays')} hint={t('documentWarnHint')}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  value={docDays}
                  onChange={(e) => setDocDays(e.target.value)}
                />
              )}
            </Field>
            <NumberField
              label={t('assetWarnDays')}
              value={s.assetWarnDays}
              onChange={(n) => setS({ ...s, assetWarnDays: n })}
            />
            <NumberField
              label={t('shortMaintenance')}
              value={s.performance.shortMaintenanceMinutes}
              onChange={(n) => setS({ ...s, performance: { ...s.performance, shortMaintenanceMinutes: n } })}
            />
            <NumberField
              label={t('endOfMonthDays')}
              value={s.performance.endOfMonthDays}
              onChange={(n) => setS({ ...s, performance: { ...s.performance, endOfMonthDays: n } })}
            />
          </div>
        </section>
      </fieldset>
      {editable && (
        <div className="flex justify-end border-t border-line px-5 py-3">
          <Button loading={busy} onClick={save}>
            {tc('save')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Firma ayarları > Personel ayarları: yasal sayılar (mali müşavir teyidine bağlı) ve listeler. */
export function StaffSettingsCard() {
  const t = useTranslations('hr.settings');
  const q = useStaffSettings();
  return (
    <Card id="staff">
      <CardHeader icon={<IdCard />} title={t('title')} description={t('description')} />
      {q.data ? <Editor initial={q.data} /> : <Skeleton className="m-5 h-48" />}
    </Card>
  );
}
