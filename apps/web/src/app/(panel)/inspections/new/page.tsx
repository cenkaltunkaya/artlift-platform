'use client';
import { FOLLOW_UP_COLORS, INSPECTION_FILE_MAX } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, ClipboardPen, FileText, Search, ShieldCheck } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { ColorName } from '@/components/inspections/badges';
import { emptyInspection, FilePicker, InspectionFields, type InspectionValues } from '@/components/inspections/inspection-fields';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { FormSteps } from '@/components/ui/accordion';
import { Card, FormActions, FormSection, PageHeader } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import type { InspectionDetail, InspectionPage } from '@/lib/inspections';
import { useDay } from '@/lib/quotes';
import { useMe } from '@/lib/session';
import type { Elevator, Page } from '@/lib/types';

/** Asansör seçimi: kod, asansör, bina veya cari adıyla arar. */
function ElevatorPicker({ value, onChange }: { value: Elevator | null; onChange: (e: Elevator | null) => void }) {
  const t = useTranslations('inspections.form');
  const tc = useTranslations('common');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const scoped = useMe().dataScope === 'ASSIGNED';
  const list = useQuery({
    queryKey: ['elevator-pick', query],
    queryFn: () => api<Page<Elevator>>(`/elevators?limit=8${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    // Ar-Ge tur 8: teknisyen (ASSIGNED) en az 2 harfle arar.
    enabled: !value && (!scoped || query.length >= 2),
  });
  if (value)
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-brand/40 bg-brand-soft/50 px-3 py-2 text-sm">
        <span className="min-w-0">
          <span className="block font-medium">
            {value.building.name} – {value.name} <span className="font-mono text-xs text-muted">{value.code}</span>
          </span>
          <span className="block text-[0.8125rem] text-muted">{value.building.customer.name}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          {tc('edit')}
        </Button>
      </div>
    );
  return (
    <Field label={t('elevator')}>
      {(id) => (
        <div className="flex flex-col gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('elevatorSearch')} className="ps-9" type="search" autoComplete="off" />
          </div>
          <ul className={cn('max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line', !list.data?.items.length && 'hidden')}>
            {list.data?.items.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onChange(e)} className="flex w-full flex-col items-start px-3 py-2.5 text-start text-sm hover:bg-canvas">
                  <span className="font-medium">
                    {e.building.name} – {e.name} <span className="font-mono text-xs text-muted">{e.code}</span>
                  </span>
                  <span className="text-[0.8125rem] text-muted">{e.building.customer.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Field>
  );
}

function NewInspection() {
  const t = useTranslations('inspections');
  const tc = useTranslations('common');
  const router = useRouter();
  const params = useSearchParams();
  const day = useDay();
  const errorText = useErrorText();
  const preset = params.get('elevator');
  const [elevator, setElevator] = useState<Elevator | null>(null);
  const presetQ = useQuery({
    queryKey: ['elevator', preset],
    queryFn: () => api<Elevator>(`/elevators/${preset}`),
    enabled: !!preset && !elevator,
  });
  const picked = elevator ?? presetQ.data ?? null;
  const [kind, setKind] = useState<'ANNUAL' | 'FOLLOW_UP'>(params.get('kind') === 'FOLLOW_UP' ? 'FOLLOW_UP' : 'ANNUAL');
  const [follows, setFollows] = useState(params.get('follows') ?? '');
  const [values, setValues] = useState<InspectionValues>(emptyInspection);
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const previous = useQuery({
    queryKey: ['inspections', 'records', 'follow-targets', picked?.id],
    queryFn: () => api<InspectionPage>(`/inspections?elevatorId=${picked!.id}&status=APPROVED&limit=50`),
    enabled: !!picked && kind === 'FOLLOW_UP',
  });
  const targets = previous.data?.items.filter((r) => FOLLOW_UP_COLORS.includes(r.labelColor)) ?? [];

  const submit = async () => {
    const errs: Record<string, string> = {};
    if (!values.labelColor) errs.labelColor = 'errors.required';
    if (!picked) errs.elevator = 'errors.required';
    setErrors(errs);
    if (Object.keys(errs).length) {
      if (errs.elevator) toast.error(t('form.elevatorRequired'));
      return;
    }
    const form = new FormData();
    form.append(
      'data',
      JSON.stringify({
        elevatorId: picked!.id,
        kind,
        followsInspectionId: kind === 'FOLLOW_UP' && follows ? follows : null,
        inspectedOn: values.inspectedOn,
        bodyName: values.bodyName,
        inspectorName: values.inspectorName,
        reportNo: values.reportNo,
        labelColor: values.labelColor,
        validUntil: values.validUntil || null,
        fixDeadline: values.fixDeadline || null,
        note: values.note,
        accompaniedById: values.accompaniedById || null,
      }),
    );
    for (const f of files) form.append('files', f, f.name);
    setBusy(true);
    try {
      const r = await api<InspectionDetail>('/inspections', { method: 'POST', form });
      toast.success(t('form.saved', { number: r.number }));
      router.push(`/inspections/${r.id}?defects=1`);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <BackLink href="/inspections">{t('title')}</BackLink>
      <PageHeader icon={<ClipboardPen />} title={t('form.title')} description={t('form.description')} />
      <Card>
        {/* Telefonda adım adım: asansör → sonuç → belgeler (Cenk 20.12); geniş ekranda tek sayfa. */}
        <FormSteps
          validate={(_, step) => {
            if (step === 'ins-elevator') return !!picked || t('form.elevatorRequired');
            if (step === 'ins-result' && !values.labelColor) {
              setErrors((e) => ({ ...e, labelColor: 'errors.required' }));
              return false;
            }
            return true;
          }}
        >
        <FormSection id="ins-elevator" icon={<ElevatorIcon />} title={t('form.sectionElevator')} description={t('form.sectionElevatorHint')}>
          <div className="flex flex-col gap-4">
            <ElevatorPicker value={picked} onChange={(e) => { setElevator(e); if (!e) router.replace('/inspections/new'); }} />
            <div role="radiogroup" aria-label={t('form.kind')} className="grid grid-cols-2 gap-2 sm:max-w-md">
              {(['ANNUAL', 'FOLLOW_UP'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => setKind(k)}
                  className={cn('h-11 rounded-lg border-2 text-sm font-medium', kind === k ? 'border-brand bg-brand-soft' : 'border-line')}
                >
                  {t(`kind.${k}`)}
                </button>
              ))}
            </div>
            {kind === 'FOLLOW_UP' && picked && (
              <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('form.follows')}>
                <p className="text-sm font-medium">{t('form.follows')}</p>
                {targets.map((r, i) => (
                  <label key={r.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm has-checked:border-brand has-checked:bg-brand-soft/50">
                    <input type="radio" name="follows" checked={follows ? follows === r.id : i === 0} onChange={() => setFollows(r.id)} className="accent-(--color-brand)" />
                    <span className="font-mono">{r.number}</span>
                    <ColorName color={r.labelColor} />
                    <span className="text-muted">{day(r.inspectedOn)}</span>
                  </label>
                ))}
                <p className="text-[0.8125rem] text-muted">{targets.length ? t('form.followsHint') : t('form.noFollowTarget')}</p>
              </div>
            )}
          </div>
        </FormSection>
        <FormSection id="ins-result" icon={<ShieldCheck />} title={t('form.sectionResult')} description={t('form.sectionResultHint')}>
          <InspectionFields value={values} onChange={setValues} errors={errors} district={picked?.building.district ?? null} />
        </FormSection>
        <FormSection id="ins-files" icon={<FileText />} title={t('form.sectionFiles')} description={t('form.sectionFilesHint', { max: INSPECTION_FILE_MAX })}>
          <FilePicker files={files} onChange={setFiles} max={INSPECTION_FILE_MAX} />
        </FormSection>
        <FormActions>
          <Button variant="ghost" onClick={() => router.back()}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={submit}>
            <Check className="size-4" aria-hidden />
            {t('form.submit')}
          </Button>
        </FormActions>
        </FormSteps>
      </Card>
    </div>
  );
}

export default function NewInspectionPage() {
  return (
    <Suspense>
      <NewInspection />
    </Suspense>
  );
}
