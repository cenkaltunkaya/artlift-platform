'use client';
import type { ReportSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PieChart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { SwitchRow } from '@/components/ui/switch';
import { api, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

type TargetKey = keyof ReportSettings['faultTargets'];
const KEYS: TargetKey[] = ['claimMinutes', 'arrivalMinutes', 'arrivalTrappedMinutes', 'resolutionMinutes'];

function Editor({ initial }: { initial: ReportSettings }) {
  const t = useTranslations('reportPages.settings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage');
  const [targets, setTargets] = useState<Record<TargetKey, string>>(
    () => Object.fromEntries(KEYS.map((k) => [k, initial.faultTargets[k] === null ? '' : String(initial.faultTargets[k])])) as Record<TargetKey, string>,
  );
  const [weekly, setWeekly] = useState(initial.weeklyDigest);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = {
        faultTargets: Object.fromEntries(KEYS.map((k) => [k, targets[k].trim() ? Number(targets[k]) : null])),
        weeklyDigest: weekly,
      };
      const saved = await put<ReportSettings>('/settings/reports', body);
      qc.setQueryData(['report-settings'], saved);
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
          <p className="text-sm font-semibold">{t('targets')}</p>
          <p className="mb-3 text-[0.8125rem] text-muted">{t('targetsHint')}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {KEYS.map((k) => (
              <Field key={k} label={t(`target.${k}`)}>
                {(id) => (
                  <span className="flex items-center gap-2">
                    <Input
                      id={id}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={10000}
                      placeholder={t('empty')}
                      value={targets[k]}
                      onChange={(e) => {
                        setTargets({ ...targets, [k]: e.target.value });
                        setDirty(true);
                      }}
                      className="w-28!"
                    />
                    <span className="text-sm text-muted">{t('minutes')}</span>
                  </span>
                )}
              </Field>
            ))}
          </div>
        </div>
        <SwitchRow
          label={t('weekly')}
          description={t('weeklyHint')}
          checked={weekly}
          disabled={!editable}
          onChange={(v) => {
            setWeekly(v);
            setDirty(true);
          }}
        />
      </fieldset>
      {editable && (
        <div className="flex justify-end border-t border-line px-5 py-3">
          <Button loading={busy} disabled={!dirty} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Firma ayarları > Rapor ayarları (Aşama 13): arıza hedef süreleri (boşsa renk yok) ve haftalık özet e-postası. */
export function ReportSettingsCard() {
  const t = useTranslations('reportPages.settings');
  const q = useQuery({ queryKey: ['report-settings'], queryFn: () => api<ReportSettings>('/settings/reports') });
  return (
    <Card id="reports">
      <CardHeader icon={<PieChart />} title={t('title')} description={t('description')} />
      {q.data ? <Editor initial={q.data} /> : <Skeleton className="m-5 h-40" />}
    </Card>
  );
}
