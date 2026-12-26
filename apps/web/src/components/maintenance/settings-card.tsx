'use client';
import { maintenanceSettingsSchema, type Checklist, type MaintenanceSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ClipboardCheck, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

type GroupText = { id: string; title: string; text: string; items: Checklist[number]['items'] };

const toText = (c: Checklist): GroupText[] => c.map((g) => ({ id: g.id, title: g.title, text: g.items.map((i) => i.title).join('\n'), items: g.items }));

/** Metinden listeye: başlığı aynı kalan maddeler kimliğini korur (geçmiş raporlar bozulmaz). */
function fromText(groups: GroupText[]): Checklist {
  return groups.map((g) => {
    const used = new Set<string>();
    const items = g.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((title) => {
        const prev = g.items.find((i) => i.title === title && !used.has(i.id));
        const id = prev?.id ?? `${g.id}-${Math.random().toString(36).slice(2, 8)}`;
        used.add(id);
        return { id, title };
      });
    return { id: g.id, title: g.title.trim(), items };
  });
}

function Editor({ initial }: { initial: MaintenanceSettings }) {
  const t = useTranslations('maintenanceSettings');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const editable = can('settings.manage');
  const [radius, setRadius] = useState(String(initial.radiusM));
  const [locationRequired, setLocationRequired] = useState(initial.locationRequired);
  const [qrRequired, setQrRequired] = useState(initial.qrRequired);
  const [redLabelBlocked, setRedLabelBlocked] = useState(initial.redLabelBlocked);
  const [groups, setGroups] = useState<GroupText[]>(toText(initial.checklist));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (next: GroupText[]) => {
    setGroups(next);
    setDirty(true);
  };
  const move = (i: number, dir: -1 | 1) => {
    const n = [...groups];
    [n[i], n[i + dir]] = [n[i + dir]!, n[i]!];
    change(n);
  };

  const save = async () => {
    const body = { radiusM: Number(radius), locationRequired, qrRequired, redLabelBlocked, checklist: fromText(groups) };
    const parsed = maintenanceSettingsSchema.safeParse(body);
    if (!parsed.success) {
      setError(t('invalid'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const saved = await put<MaintenanceSettings>('/settings/maintenance', parsed.data);
      qc.setQueryData(['maintenance-settings'], saved);
      setGroups(toText(saved.checklist));
      setLocationRequired(saved.locationRequired);
      setQrRequired(saved.qrRequired);
      setRedLabelBlocked(saved.redLabelBlocked);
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
        <div className="flex flex-col gap-3">
          <div>
            <Checkbox
              label={t('locationRequired.label')}
              checked={locationRequired}
              onChange={(e) => {
                setLocationRequired(e.target.checked);
                setDirty(true);
              }}
            />
            <p className="ms-7 mt-0.5 text-note text-muted">{t('locationRequired.hint')}</p>
          </div>
          <div>
            <Checkbox
              label={t('qrRequired.label')}
              checked={qrRequired}
              onChange={(e) => {
                setQrRequired(e.target.checked);
                setDirty(true);
              }}
            />
            <p className="ms-7 mt-0.5 text-note text-muted">{t('qrRequired.hint')}</p>
          </div>
          <div>
            <Checkbox
              label={t('redLabelBlocked.label')}
              checked={redLabelBlocked}
              onChange={(e) => {
                setRedLabelBlocked(e.target.checked);
                setDirty(true);
              }}
            />
            <p className="ms-7 mt-0.5 text-note text-muted">{t('redLabelBlocked.hint')}</p>
          </div>
        </div>
        <Field label={t('radius')} hint={t('radiusHint')} className="max-w-xs">
          {(id, d) => (
            <div className="flex items-center gap-2">
              <Input
                id={id}
                aria-describedby={d}
                type="number"
                inputMode="numeric"
                min={20}
                max={2000}
                value={radius}
                onChange={(e) => {
                  setRadius(e.target.value);
                  setDirty(true);
                }}
                className="w-28!"
              />
              <span className="text-sm text-muted">{t('meters')}</span>
            </div>
          )}
        </Field>
        <div>
          <h3 className="text-sm font-semibold">{t('checklist')}</h3>
          <p className="mb-3 text-note text-muted">{t('checklistHint')}</p>
          <div className="flex flex-col gap-3">
            {groups.map((g, i) => (
              <div key={g.id} className="rounded-lg border border-line p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Input
                    aria-label={t('groupTitle')}
                    value={g.title}
                    onChange={(e) => change(groups.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                    className="h-9 flex-1 font-medium"
                  />
                  {editable && (
                    <>
                      <Button size="sm" variant="ghost" aria-label={t('up')} disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="size-4" aria-hidden />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={t('down')} disabled={i === groups.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="size-4" aria-hidden />
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={t('removeGroup', { group: g.title })} onClick={() => change(groups.filter((_, j) => j !== i))}>
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
                <Textarea
                  aria-label={t('items', { group: g.title })}
                  rows={Math.min(12, Math.max(3, g.text.split('\n').length))}
                  value={g.text}
                  onChange={(e) => change(groups.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  className="text-sm"
                />
              </div>
            ))}
          </div>
          {editable && (
            <Button
              size="sm"
              variant="secondary"
              className="mt-3"
              onClick={() => change([...groups, { id: `g${Math.random().toString(36).slice(2, 7)}`, title: t('newGroup'), text: '', items: [] }])}
            >
              <Plus className="size-4" aria-hidden />
              {t('addGroup')}
            </Button>
          )}
        </div>
        {error && <Alert>{error}</Alert>}
      </fieldset>
      {editable && (
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button loading={busy} disabled={!dirty} onClick={save}>
            {t('save')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Bakım ayarları: konum mesafesi ve kontrol listesi şablonu. */
export function MaintenanceSettingsCard() {
  const t = useTranslations('maintenanceSettings');
  const q = useQuery({ queryKey: ['maintenance-settings'], queryFn: () => api<MaintenanceSettings>('/settings/maintenance') });
  return (
    <Card id="maintenance">
      <CardHeader icon={<ClipboardCheck />} title={t('title')} description={t('description')} />
      {q.data ? <Editor key={`${q.data.locationRequired}${q.data.qrRequired}${q.data.redLabelBlocked}`} initial={q.data} /> : <Skeleton className="m-5 h-64" />}
    </Card>
  );
}
