'use client';
import { BURSA_DISTRICTS, type InspectionSettings } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus, ShieldCheck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useInspectionSettings } from '@/lib/inspections';
import { useCan } from '@/lib/session';

const num = (v: string) => v.replace(/\D/g, '').slice(0, 3);

function Editor({ initial }: { initial: InspectionSettings }) {
  const t = useTranslations('inspections.settings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage') || can('inspection.manage');
  const [days, setDays] = useState<number[]>(initial.reminderDays);
  const [newDay, setNewDay] = useState('');
  const [sms, setSms] = useState(String(initial.customerSmsDays));
  const [yellowFix, setYellowFix] = useState(String(initial.yellowFixDays));
  const [redFix, setRedFix] = useState(String(initial.redFixDays));
  const [warn, setWarn] = useState(String(initial.followUpWarnDays));
  const [bodies, setBodies] = useState(initial.bodies.join('\n'));
  const [districtBodies, setDistrictBodies] = useState<Record<string, string>>(initial.districtBodies);
  const rowId = useId();
  const bodyList = [...new Set(bodies.split('\n').map((l) => l.trim()).filter(Boolean))];
  /** Listeden çıkarılan kuruluşa bağlı ilçe boş görünür ve boş kaydedilir. */
  const mapped = (district: string) => (bodyList.includes(districtBodies[district] ?? '') ? districtBodies[district]! : '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const touch = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setDirty(true);
  };
  const addDay = () => {
    const n = Number(newDay);
    if (!(n >= 1 && n <= 365) || days.includes(n) || days.length >= 5) return;
    setDays([...days, n].sort((a, b) => b - a));
    setNewDay('');
    setDirty(true);
  };
  const save = async () => {
    setBusy(true);
    try {
      const saved = await put<InspectionSettings>('/settings/inspections', {
        reminderDays: days,
        customerSmsDays: Number(sms || 0),
        yellowFixDays: Number(yellowFix),
        redFixDays: Number(redFix),
        followUpWarnDays: Number(warn),
        bodies: bodyList,
        districtBodies: Object.fromEntries(BURSA_DISTRICTS.map((d) => [d, mapped(d)]).filter(([, b]) => b)),
      });
      qc.setQueryData(['inspection-settings'], saved);
      setDirty(false);
      toast.success(t('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <fieldset disabled={!editable} className="flex flex-col gap-5 p-5">
        <div>
          <p className="text-sm font-medium">{t('reminderDays')}</p>
          <p className="mb-2 text-[0.8125rem] text-muted">{t('reminderDaysHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {days.map((d) => (
              <span key={d} className="inline-flex h-10 items-center gap-1 rounded-full bg-brand-soft ps-3 pe-1 text-sm font-medium text-brand-strong">
                {t('dayChip', { days: d })}
                {editable && days.length > 1 && (
                  <button type="button" aria-label={t('removeDay', { days: d })} onClick={touch(() => setDays(days.filter((x) => x !== d)))} className="flex size-8 items-center justify-center rounded-full hover:bg-brand/10">
                    <X className="size-4" aria-hidden />
                  </button>
                )}
              </span>
            ))}
            {editable && days.length < 5 && (
              <span className="inline-flex items-center gap-1">
                <Input aria-label={t('newDay')} inputMode="numeric" value={newDay} onChange={(e) => setNewDay(num(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addDay())} className="w-20!" />
                <Button variant="secondary" className="size-10 px-0" aria-label={t('addDay')} onClick={addDay}>
                  <Plus className="size-4" aria-hidden />
                </Button>
              </span>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('customerSmsDays')} hint={t('customerSmsDaysHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={sms} onChange={(e) => touch(setSms)(num(e.target.value))} className="w-24!" />}
          </Field>
          <Field label={t('yellowFixDays')} hint={t('yellowFixDaysHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={yellowFix} onChange={(e) => touch(setYellowFix)(num(e.target.value))} className="w-24!" />}
          </Field>
          <Field label={t('redFixDays')} hint={t('redFixDaysHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={redFix} onChange={(e) => touch(setRedFix)(num(e.target.value))} className="w-24!" />}
          </Field>
          <Field label={t('followUpWarnDays')} hint={t('followUpWarnDaysHint')}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={warn} onChange={(e) => touch(setWarn)(num(e.target.value))} className="w-24!" />}
          </Field>
        </div>
        <Field label={t('bodies')} hint={t('bodiesHint')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={4} value={bodies} onChange={(e) => touch(setBodies)(e.target.value)} />}
        </Field>
        <section aria-labelledby={`${rowId}-h`}>
          <h3 id={`${rowId}-h`} className="flex items-center gap-2 text-sm font-medium">
            <MapPin className="size-4 text-brand" aria-hidden />
            {t('districts')}
          </h3>
          <p className="mb-3 text-[0.8125rem] text-muted">{bodyList.length ? t('districtsHint') : t('districtsEmpty')}</p>
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="district-bodies">
            {BURSA_DISTRICTS.map((district, i) => (
              <li key={district} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                <label htmlFor={`${rowId}-${i}`} className="text-sm sm:w-36 sm:shrink-0">
                  {district}
                </label>
                <Select
                  id={`${rowId}-${i}`}
                  value={mapped(district)}
                  disabled={!bodyList.length}
                  onChange={(e) => touch(setDistrictBodies)({ ...districtBodies, [district]: e.target.value })}
                  className="h-11 w-full min-w-0 sm:h-10 sm:flex-1"
                >
                  <option value="">{t('noBody')}</option>
                  {bodyList.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        </section>
      </fieldset>
      {editable && (
        <div className="flex justify-end border-t border-line px-5 py-3">
          <Button loading={busy} disabled={!dirty || !yellowFix || !redFix || !warn} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </>
  );
}

export function InspectionSettingsCard() {
  const t = useTranslations('inspections.settings');
  const q = useInspectionSettings();
  return (
    <Card id="inspections">
      <CardHeader icon={<ShieldCheck />} title={t('title')} description={t('description')} />
      {q.data ? <Editor initial={q.data} /> : <Skeleton className="m-5 h-48" />}
    </Card>
  );
}
