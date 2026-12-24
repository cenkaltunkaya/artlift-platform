'use client';
import { TriangleAlert } from 'lucide-react';
import { DEFAULT_FAULT_TARGETS, type FaultSettings, type FaultTargets } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import type { StaffRef } from '@/lib/types';

function Editor({ initial }: { initial: FaultSettings }) {
  const t = useTranslations('faultSettings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage');
  const group = initial.checklist[0]!;
  const [text, setText] = useState(group.items.map((i) => i.title).join('\n'));
  const [alertIds, setAlertIds] = useState<string[]>(initial.alertUserIds);
  const [minutes, setMinutes] = useState(String(initial.escalationMinutes));
  // Ek istekler 1: acil parça talebi tekrar uyarısı ve "müşteri cevap vermedi" süreleri
  const [partsMinutes, setPartsMinutes] = useState(String(initial.partsEscalationMinutes ?? 15));
  const [silentMinutes, setSilentMinutes] = useState(String(initial.partsCustomerSilentMinutes ?? 120));
  // Ar-Ge tur 8: sahaya varış hedef süreleri (dk)
  const [targets, setTargets] = useState<Record<keyof FaultTargets, string>>(() => {
    const v = { ...DEFAULT_FAULT_TARGETS, ...initial.targets };
    return { trappedMinutes: String(v.trappedMinutes), urgentMinutes: String(v.urgentMinutes), normalMinutes: String(v.normalMinutes) };
  });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffRef[]>('/elevators/staff-options'), staleTime: 60_000 });

  const save = async () => {
    // Başlığı aynı kalan madde kimliğini korur (geçmiş arızalar bozulmaz).
    const used = new Set<string>();
    const items = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((title) => {
        const prev = group.items.find((i) => i.title === title && !used.has(i.id));
        const id = prev?.id ?? `f-${Math.random().toString(36).slice(2, 8)}`;
        used.add(id);
        return { id, title };
      });
    setBusy(true);
    try {
      const saved = await put<FaultSettings>('/settings/faults', { checklist: [{ ...group, items }], alertUserIds: staff.data ? alertIds.filter((id) => staff.data.some((s) => s.id === id)) : alertIds, escalationMinutes: Number(minutes), partsEscalationMinutes: Number(partsMinutes), partsCustomerSilentMinutes: Number(silentMinutes), targets: { trappedMinutes: Number(targets.trappedMinutes), urgentMinutes: Number(targets.urgentMinutes), normalMinutes: Number(targets.normalMinutes) } });
      qc.setQueryData(['fault-settings'], saved);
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
          <p className="text-sm font-semibold">{t('alertUsers')}</p>
          <p className="mb-2 text-[0.8125rem] text-muted">{t('alertUsersHint')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {staff.data?.map((s) => (
              <Checkbox
                key={s.id}
                label={fullName(s)}
                checked={alertIds.includes(s.id)}
                onChange={(e) => {
                  setAlertIds(e.target.checked ? [...alertIds, s.id] : alertIds.filter((x) => x !== s.id));
                  setDirty(true);
                }}
              />
            ))}
          </div>
          {/* Denetim 24.12.2026 (backend-saha-21): seçili ama artık aktif olmayan kişiler (uyarı onlara gitmez). */}
          {staff.data && alertIds.some((id) => !staff.data.some((s) => s.id === id)) && (
            <p className="mt-2 text-[0.8125rem] text-danger" role="status">
              {t('alertInactive', { count: alertIds.filter((id) => !staff.data.some((s) => s.id === id)).length })}
            </p>
          )}
        </div>
        <Field label={t('escalation')} hint={t('escalationHint')} className="max-w-xs">
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              type="number"
              min={1}
              max={60}
              value={minutes}
              onChange={(e) => {
                setMinutes(e.target.value);
                setDirty(true);
              }}
              className="w-24!"
            />
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('partsEscalation')} hint={t('partsEscalationHint')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                type="number"
                min={5}
                max={240}
                value={partsMinutes}
                onChange={(e) => {
                  setPartsMinutes(e.target.value);
                  setDirty(true);
                }}
                className="w-24!"
              />
            )}
          </Field>
          <Field label={t('partsSilent')} hint={t('partsSilentHint')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                type="number"
                min={15}
                max={1440}
                value={silentMinutes}
                onChange={(e) => {
                  setSilentMinutes(e.target.value);
                  setDirty(true);
                }}
                className="w-24!"
              />
            )}
          </Field>
        </div>
        <div>
          <p className="text-sm font-semibold">{t('targets')}</p>
          <p className="mb-2 text-[0.8125rem] text-muted">{t('targetsHint')}</p>
          <div className="grid gap-5 sm:grid-cols-3">
            {(
              [
                ['trappedMinutes', 'targetTrapped', 5, 1440],
                ['urgentMinutes', 'targetUrgent', 10, 2880],
                ['normalMinutes', 'targetNormal', 30, 10080],
              ] as const
            ).map(([k, label, min, max]) => (
              <Field key={k} label={t(label)}>
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={min}
                    max={max}
                    value={targets[k]}
                    onChange={(e) => {
                      setTargets({ ...targets, [k]: e.target.value });
                      setDirty(true);
                    }}
                    className="w-28!"
                  />
                )}
              </Field>
            ))}
          </div>
        </div>
        <Field label={t('checklist')} hint={t('checklistHint')}>
          {(id, d) => (
            <Textarea
              id={id}
              aria-describedby={d}
              rows={10}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setDirty(true);
              }}
              className="text-sm"
            />
          )}
        </Field>
      </fieldset>
      {editable && (
        <div className="flex justify-end border-t border-line px-5 py-3">
          <Button loading={busy} disabled={!dirty || !text.trim()} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </>
  );
}

export function FaultSettingsCard() {
  const t = useTranslations('faultSettings');
  const q = useQuery({ queryKey: ['fault-settings'], queryFn: () => api<FaultSettings>('/settings/faults') });
  return (
    <Card id="faults">
      <CardHeader icon={<TriangleAlert />} title={t('title')} description={t('description')} />
      {q.data ? <Editor initial={q.data} /> : <Skeleton className="m-5 h-48" />}
    </Card>
  );
}
