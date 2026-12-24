'use client';
import { DEFECT_RESPONSIBILITIES, EN81_COLORS, type DefectResponsibility, type En81Color } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Ban, Camera, CheckCircle2, FilePlus2, ListPlus, MoreHorizontal, Pencil, RotateCcw, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState } from '@/components/ui/misc';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { api, ApiError, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { inspectionFileUrl, type Defect, type InspectionDetail } from '@/lib/inspections';
import { compressImage } from '@/lib/maintenance';
import type { WorkOrderSettingsView } from '@/lib/work-orders';
import { ColorName, ColorPicker, DefectStatusBadge, ResponsibilityBadge } from './badges';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';

type Source = 'en81' | 'tasks' | 'free';

/** Kusur ekleme: EN 81-20 listesinden (gruplu), müşteriye ait işlerden veya serbest yazarak. */
export function AddDefectsDialog({ inspection, open, onOpenChange, onSaved }: { inspection: InspectionDetail; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (r: InspectionDetail) => void }) {
  const t = useTranslations('inspections.defects');
  const ti = useTranslations('inspections');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const settings = useQuery({ queryKey: ['work-order-settings'], queryFn: () => api<WorkOrderSettingsView>('/settings/work-orders'), staleTime: 60_000, enabled: open });
  const [source, setSource] = useState<Source>('en81');
  const [q, setQ] = useState('');
  const [en81, setEn81] = useState<string[]>([]);
  const [tasks, setTasks] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [color, setColor] = useState<En81Color>('YELLOW');
  const [responsibility, setResponsibility] = useState<DefectResponsibility>('OURS');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const used = new Set(inspection.defects.map((d) => d.en81ItemId).filter(Boolean));
  const groups = useMemo(() => {
    const words = q.trim().toLocaleLowerCase('tr');
    const m = new Map<string, WorkOrderSettingsView['en81Items']>();
    for (const i of settings.data?.en81Items ?? []) {
      if (words && !`${i.group} ${i.title}`.toLocaleLowerCase('tr').includes(words)) continue;
      m.set(i.group, [...(m.get(i.group) ?? []), i]);
    }
    return [...m.entries()];
  }, [settings.data, q]);
  const freeOk = title.trim().length > 0;
  const count = en81.length + tasks.length + (freeOk ? 1 : 0);
  const toggle = (list: string[], set: (l: string[]) => void, id: string, on: boolean) => set(on ? [...list, id] : list.filter((x) => x !== id));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const defects = [
        ...en81.map((id) => ({ en81ItemId: id, responsibility: 'OURS' as const, note: '' })),
        ...tasks.map((id) => ({ customerTaskId: id, responsibility: 'CUSTOMER' as const, note: '' })),
        ...(freeOk ? [{ title: title.trim(), color, responsibility, note }] : []),
      ];
      const r = await post<InspectionDetail>(`/inspections/${inspection.id}/defects`, { defects });
      toast.success(t('added', { count: defects.length }));
      onSaved(r);
      setEn81([]);
      setTasks([]);
      setTitle('');
      setNote('');
      onOpenChange(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={t('addTitle')}
      description={t('addHint')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!count} onClick={submit}>
            {t('addSubmit', { count })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label={t('source')} className="flex gap-1 rounded-lg bg-canvas p-1">
          {(['en81', 'tasks', 'free'] as const).map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={source === s}
              onClick={() => setSource(s)}
              className={cn('h-10 flex-1 rounded-md px-2 text-sm font-medium', source === s ? 'bg-surface shadow-sm' : 'text-muted')}
            >
              {t(`sourceTab.${s}`)}
              {s === 'en81' && en81.length > 0 && ` (${en81.length})`}
              {s === 'tasks' && tasks.length > 0 && ` (${tasks.length})`}
            </button>
          ))}
        </div>
        {source === 'en81' && (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchEn81')} aria-label={t('searchEn81')} className="ps-9" />
            </div>
            <div className="max-h-[45dvh] overflow-y-auto rounded-lg border border-line">
              {groups.length === 0 ? (
                <p className="p-4 text-sm text-muted">{settings.isLoading ? tc('loading') : t('noEn81')}</p>
              ) : (
                groups.map(([group, items]) => (
                  <fieldset key={group} className="border-b border-line last:border-b-0">
                    <legend className="sr-only">{group}</legend>
                    <p aria-hidden className="sticky top-0 bg-canvas px-3 py-1.5 text-xs font-semibold text-muted">
                      {group}
                    </p>
                    {items.map((i) => (
                      <label key={i.id} className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-canvas/60">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4.5 accent-(--color-brand)"
                          checked={en81.includes(i.id)}
                          onChange={(e) => toggle(en81, setEn81, i.id, e.target.checked)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block">{i.title}</span>
                          <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <ColorName color={i.color} />
                            {used.has(i.id) && <span>· {t('alreadyAdded')}</span>}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ))
              )}
            </div>
          </>
        )}
        {source === 'tasks' && (
          <div className="flex flex-col gap-1 rounded-lg border border-line p-2">
            {settings.data?.customerTaskTemplates.length ? (
              settings.data.customerTaskTemplates.map((c) => (
                <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-sm hover:bg-canvas/60">
                  <input type="checkbox" className="size-4.5 accent-(--color-brand)" checked={tasks.includes(c.id)} onChange={(e) => toggle(tasks, setTasks, c.id, e.target.checked)} />
                  {c.title}
                </label>
              ))
            ) : (
              <p className="p-2 text-sm text-muted">{t('noTasks')}</p>
            )}
            <p className="px-2 pt-1 text-[0.8125rem] text-muted">{t('tasksHint')}</p>
          </div>
        )}
        {source === 'free' && (
          <div className="flex flex-col gap-4">
            <Field label={t('title')}>{(id) => <Input id={id} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}</Field>
            <div>
              <p className="mb-2 text-sm font-medium">{t('color')}</p>
              <ColorPicker label={t('color')} options={EN81_COLORS} value={color} onChange={setColor} />
            </div>
            <Field label={t('responsibility')}>
              {(id) => (
                <Select id={id} value={responsibility} onChange={(e) => setResponsibility(e.target.value as DefectResponsibility)}>
                  {DEFECT_RESPONSIBILITIES.map((r) => (
                    <option key={r} value={r}>
                      {ti(`responsibility.${r}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('note')}>{(id) => <Textarea id={id} rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

function EditDefectDialog({ inspectionId, defect, onClose, onSaved }: { inspectionId: string; defect: Defect; onClose: () => void; onSaved: (r: InspectionDetail) => void }) {
  const t = useTranslations('inspections.defects');
  const ti = useTranslations('inspections');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [title, setTitle] = useState(defect.title);
  const [color, setColor] = useState<En81Color>(defect.color);
  const [responsibility, setResponsibility] = useState<DefectResponsibility>(defect.responsibility);
  const [note, setNote] = useState(defect.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('editTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!title.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                onSaved(await patch<InspectionDetail>(`/inspections/${inspectionId}/defects/${defect.id}`, { title: title.trim(), color, responsibility, note }));
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('title')}>{(id) => <Input id={id} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <div>
          <p className="mb-2 text-sm font-medium">{t('color')}</p>
          <ColorPicker label={t('color')} options={EN81_COLORS} value={color} onChange={setColor} />
        </div>
        <Field label={t('responsibility')}>
          {(id) => (
            <Select id={id} value={responsibility} onChange={(e) => setResponsibility(e.target.value as DefectResponsibility)}>
              {DEFECT_RESPONSIBILITIES.map((r) => (
                <option key={r} value={r}>
                  {ti(`responsibility.${r}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('note')}>{(id) => <Textarea id={id} rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}</Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** Kusurlar: liste, durum değişiklikleri, fotoğraf ve seçilenlerden "Revizyon teklifi hazırla". */
export function DefectsCard({ inspection, onChange, addOpen, setAddOpen }: { inspection: InspectionDetail; onChange: (r: InspectionDetail) => void; addOpen: boolean; setAddOpen: (o: boolean) => void }) {
  const t = useTranslations('inspections.defects');
  const router = useRouter();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Defect | null>(null);
  const [declining, setDeclining] = useState<Defect | null>(null);
  const [busy, setBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const can = inspection.can;
  const selectable = (d: Defect) => can.quote && (d.status === 'OPEN' || d.status === 'QUOTED');

  const update = async (d: Defect, body: object, done?: string) => {
    try {
      onChange(await patch<InspectionDetail>(`/inspections/${inspection.id}/defects/${d.id}`, body));
      if (done) toast.success(done);
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const makeQuote = async (force = false) => {
    setBusy(true);
    try {
      const r = await post<{ quoteId: string; number: string }>(`/inspections/${inspection.id}/revision-quote`, { defectIds: selected, force });
      toast.success(t('quoteCreated', { number: r.number }));
      router.push(`/quotes/${r.quoteId}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DEFECT_ALREADY_QUOTED')
        confirm({ title: t('quoteAgainTitle'), description: errorText(e), confirmLabel: t('quoteAgain'), run: () => makeQuote(true) });
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const uploadPhoto = async (file: File | undefined) => {
    if (!file || !photoFor) return;
    try {
      const url = await compressImage(file);
      const form = new FormData();
      form.append('photo', await (await fetch(url)).blob(), 'kusur.jpg');
      onChange(await api<InspectionDetail>(`/inspections/${inspection.id}/defects/${photoFor}/photo`, { method: 'POST', form }));
      toast.success(t('photoSaved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setPhotoFor(null);
      if (photoInput.current) photoInput.current.value = '';
    }
  };

  return (
    <Card>
      <CardHeader
        icon={<ListPlus />}
        title={t('cardTitle', { count: inspection.defects.length })}
        description={can.quote ? t('cardHintQuote') : undefined}
        actions={
          can.defects && (
            <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
              <ListPlus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {dialog}
      {inspection.defects.length === 0 ? (
        <EmptyState title={t('empty')} description={can.defects ? t('emptyHint') : undefined} />
      ) : (
        <ul className="divide-y divide-line" aria-label={t('listLabel')}>
          {inspection.defects.map((d) => (
            <li key={d.id} className="flex items-start gap-3 px-4 py-3" aria-label={d.title}>
              {can.quote && (
                <span className="flex min-h-11 items-start pt-0.5">
                  <Checkbox
                    aria-label={t('select', { title: d.title })}
                    disabled={!selectable(d)}
                    checked={selected.includes(d.id)}
                    onChange={(e) => setSelected(e.target.checked ? [...selected, d.id] : selected.filter((x) => x !== d.id))}
                  />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ColorName color={d.color} className="text-sm font-medium" />
                  <ResponsibilityBadge value={d.responsibility} />
                  <DefectStatusBadge status={d.status} />
                  {d.quote && (
                    <Link href={`/quotes/${d.quote.id}`} className="font-mono text-[0.8125rem] text-brand hover:underline">
                      {d.quote.number}
                    </Link>
                  )}
                </span>
                <p className="mt-1 text-sm font-medium">{d.title}</p>
                {d.group && <p className="text-[0.8125rem] text-muted">{d.group}</p>}
                {d.note && <p className="mt-0.5 text-[0.8125rem]">{d.note}</p>}
                {d.status === 'DECLINED' && d.declineReason && <p className="mt-0.5 text-[0.8125rem] text-muted">{t('declineReasonShown', { reason: d.declineReason })}</p>}
                {d.photoFileId && (
                  <MediaLink items={[{ url: inspectionFileUrl(inspection.id, d.photoFileId), label: t('photoOf', { title: d.title }) }]} className="mt-2 inline-block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img loading="lazy" decoding="async" src={thumbUrl(inspectionFileUrl(inspection.id, d.photoFileId))} alt={t('photoOf', { title: d.title })} className="size-16 rounded-lg object-cover ring-1 ring-line" />
                  </MediaLink>
                )}
              </div>
              {can.defects && (
                <Menu>
                  <MenuTrigger asChild>
                    <Button variant="ghost" className="size-11 shrink-0 px-0 sm:size-9" aria-label={t('actions', { title: d.title })}>
                      <MoreHorizontal className="size-4" aria-hidden />
                    </Button>
                  </MenuTrigger>
                  <MenuContent>
                    <MenuItem icon={<Pencil />} onSelect={() => setEditing(d)}>
                      {t('edit')}
                    </MenuItem>
                    {d.status !== 'FIXED' && (
                      <MenuItem icon={<CheckCircle2 />} onSelect={() => void update(d, { status: 'FIXED' }, t('markedFixed'))}>
                        {t('markFixed')}
                      </MenuItem>
                    )}
                    {(d.status === 'FIXED' || d.status === 'DECLINED') && (
                      <MenuItem icon={<RotateCcw />} onSelect={() => void update(d, { status: 'OPEN' })}>
                        {t('reopen')}
                      </MenuItem>
                    )}
                    {d.status !== 'DECLINED' && (
                      <MenuItem icon={<Ban />} onSelect={() => setDeclining(d)}>
                        {t('decline')}
                      </MenuItem>
                    )}
                    <MenuItem
                      icon={<Camera />}
                      onSelect={() => {
                        setPhotoFor(d.id);
                        setTimeout(() => photoInput.current?.click(), 0);
                      }}
                    >
                      {d.photoFileId ? t('changePhoto') : t('addPhoto')}
                    </MenuItem>
                  </MenuContent>
                </Menu>
              )}
            </li>
          ))}
        </ul>
      )}
      {can.quote && inspection.defects.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-3 rounded-b-xl border-t border-line bg-canvas/60 px-4 py-3">
          <p className="me-auto text-[0.8125rem] text-muted">{t('selectedHint', { count: selected.length })}</p>
          <Button loading={busy} disabled={!selected.length} onClick={() => void makeQuote()}>
            <FilePlus2 className="size-4" aria-hidden />
            {t('makeQuote')}
          </Button>
        </div>
      )}
      <input ref={photoInput} type="file" accept="image/*" capture="environment" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => void uploadPhoto(e.target.files?.[0])} />
      {can.defects && <AddDefectsDialog inspection={inspection} open={addOpen} onOpenChange={setAddOpen} onSaved={onChange} />}
      {editing && <EditDefectDialog inspectionId={inspection.id} defect={editing} onClose={() => setEditing(null)} onSaved={onChange} />}
      <SimpleDialog
        open={!!declining}
        onOpenChange={(o) => !o && setDeclining(null)}
        title={t('declineTitle')}
        description={declining?.title}
        label={t('declineReason')}
        hint={t('declineHint')}
        kind="reason"
        confirmLabel={t('decline')}
        onSubmit={async (reason) => {
          onChange(await patch<InspectionDetail>(`/inspections/${inspection.id}/defects/${declining!.id}`, { status: 'DECLINED', declineReason: reason }));
        }}
      />
    </Card>
  );
}
