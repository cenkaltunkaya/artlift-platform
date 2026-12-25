'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileBadge, FileText, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { MediaLink } from '@/components/ui/media-viewer';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import { api, post, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

/** Denetim 24.12.2026 (urun-18): firmanın kendi belgeleri ve bitiş tarihleri. */
interface Doc {
  id: string;
  name: string;
  docNo: string;
  validUntil: string | null;
  note: string;
  version: number;
  state: 'NO_DATE' | 'VALID' | 'DUE_SOON' | 'EXPIRED';
  file: { id: string; name: string; mime: string } | null;
}
const TONE = { NO_DATE: 'neutral', VALID: 'success', DUE_SOON: 'warning', EXPIRED: 'danger' } as const;
const KEY = ['company-documents'];

export function CompanyDocumentsCard() {
  const t = useTranslations('settings.companyDocs');
  const tc = useTranslations('common');
  const d = useDate();
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const canEdit = can('settings.manage');
  const q = useQuery({ queryKey: KEY, queryFn: () => api<Doc[]>('/company-documents') });
  const [editing, setEditing] = useState<Doc | 'new' | null>(null);
  const [removing, setRemoving] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [docNo, setDocNo] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [note, setNote] = useState('');
  const [remind, setRemind] = useState(true);
  const rows = q.data ?? [];

  const open = (doc: Doc | 'new') => {
    setName(doc === 'new' ? '' : doc.name);
    setDocNo(doc === 'new' ? '' : doc.docNo);
    setValidUntil(doc === 'new' ? '' : (doc.validUntil ?? ''));
    setNote(doc === 'new' ? '' : doc.note);
    setRemind(true);
    setEditing(doc);
  };
  const save = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      const body = { name, docNo, validUntil: validUntil || null, note, remind };
      const next = editing === 'new' ? await post<Doc[]>('/company-documents', body) : await put<Doc[]>(`/company-documents/${editing.id}`, { ...body, version: editing.version });
      qc.setQueryData(KEY, next);
      toast.success(t('saved'));
      setEditing(null);
    } catch (e) {
      toast.error(errorText(e));
      void q.refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-testid="company-documents">
      <CardHeader
        icon={<FileBadge />}
        title={t('title')}
        description={t('description')}
        summary={q.data ? t('summary', { count: rows.length }) : undefined}
        actions={
          canEdit && (
            <Button size="sm" variant="secondary" onClick={() => open('new')}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {q.data && rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
              <FileBadge className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                  {r.name}
                  <Badge tone={TONE[r.state]}>{t(`state.${r.state}`)}</Badge>
                </p>
                <p className="break-words text-muted">
                  {[r.docNo && t('no', { no: r.docNo }), r.validUntil && t('until', { date: d.date(r.validUntil) })].filter(Boolean).join(' · ')}
                </p>
                {r.note && <p className="mt-0.5 break-words whitespace-pre-line">{r.note}</p>}
                <DocFile doc={r} canEdit={canEdit} onChanged={(next) => qc.setQueryData(KEY, next)} />
              </div>
              {canEdit && (
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" aria-label={t('edit')} title={t('edit')} onClick={() => open(r)}>
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={t('delete')} title={t('delete')} onClick={() => setRemoving(r)}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={!!editing}
        onOpenChange={(o) => !busy && !o && setEditing(null)}
        icon={<FileBadge />}
        title={editing === 'new' ? t('addTitle') : t('editTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button onClick={save} disabled={busy || !name.trim()}>
              {tc('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('name')} required>
            {(id) => <Input id={id} value={name} maxLength={120} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label={t('docNo')}>
            {(id) => <Input id={id} value={docNo} maxLength={60} onChange={(e) => setDocNo(e.target.value)} />}
          </Field>
          <Field label={t('validUntil')} hint={t('validUntilHint')}>
            {(id) => <Input id={id} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />}
          </Field>
          <Field label={t('note')}>
            {(id) => <Textarea id={id} rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          {validUntil && <Checkbox label={t('remind')} checked={remind} onChange={(e) => setRemind(e.target.checked)} />}
        </div>
      </Dialog>

      <Dialog
        open={!!removing}
        onOpenChange={(o) => !busy && !o && setRemoving(null)}
        tone="danger"
        icon={<Trash2 />}
        title={t('deleteTitle')}
        description={t('deleteText')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                if (!removing) return;
                setBusy(true);
                try {
                  qc.setQueryData(KEY, await post<Doc[]>(`/company-documents/${removing.id}/delete`, {}));
                  toast.success(t('deleted'));
                  setRemoving(null);
                } catch (e) {
                  toast.error(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('delete')}
            </Button>
          </>
        }
      />
    </Card>
  );
}

/** Belgenin taranmış hâli: aç, ekle/değiştir, kaldır (kaldırılan dosya silinmez). */
function DocFile({ doc, canEdit, onChanged }: { doc: Doc; canEdit: boolean; onChanged: (rows: Doc[]) => void }) {
  const t = useTranslations('settings.companyDocs');
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<Doc[]>, done: string) => {
    setBusy(true);
    try {
      onChanged(await work());
      toast.success(done);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const upload = (f: File | undefined) => {
    if (!f) return;
    const form = new FormData();
    form.append('file', f);
    void run(() => api<Doc[]>(`/company-documents/${doc.id}/file`, { method: 'POST', form }), t('fileAdded'));
  };
  if (!doc.file && !canEdit) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-testid="company-document-file">
      {doc.file && (
        <MediaLink
          // Dosya değişince eski dosya önbellekten açılmasın diye kimliği adrese eklenir.
          items={[{ url: `/api/v1/company-documents/${doc.id}/file?v=${doc.file.id}`, label: doc.file.name, kind: doc.file.mime.startsWith('image/') ? 'image' : 'file' }]}
          index={0}
          className="inline-flex min-h-8 max-w-full items-center gap-1.5 font-medium text-brand hover:underline"
        >
          <FileText className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{doc.file.name}</span>
        </MediaLink>
      )}
      {canEdit && (
        <>
          <Button size="sm" variant="ghost" loading={busy} onClick={() => input.current?.click()}>
            <Paperclip className="size-4" aria-hidden />
            {doc.file ? t('fileReplace') : t('fileAdd')}
          </Button>
          {doc.file && (
            <Button size="sm" variant="ghost" disabled={busy} aria-label={t('fileRemove')} title={t('fileRemove')} onClick={() => void run(() => post<Doc[]>(`/company-documents/${doc.id}/file/remove`, {}), t('fileRemoved'))}>
              <X className="size-4" aria-hidden />
            </Button>
          )}
          <input ref={input} type="file" accept="image/*,application/pdf" hidden aria-label={t('fileAdd')} onChange={(e) => upload(e.target.files?.[0])} />
        </>
      )}
    </div>
  );
}
