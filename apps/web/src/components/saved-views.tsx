'use client';
import type { SavedViewPath } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useIsCustomer } from '@/lib/session';

/**
 * Denetim 24.12.2026 (urun-33): kayıtlı görünümler. Listenin o anki süzgeci (adres satırındaki sorgu) adıyla kaydedilir;
 * kaydedilenler listenin üstünde düğme olarak durur. Kişiye özeldir. Süzgeç yokken "kaydet" görünmez.
 */
interface View {
  id: string;
  name: string;
  path: string;
  query: string;
}

export function SavedViews({ path }: { path: SavedViewPath }) {
  const t = useTranslations('savedViews');
  const tc = useTranslations('common');
  const isCustomer = useIsCustomer();
  const params = useSearchParams();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const key = ['saved-views', path];
  const q = useQuery({ queryKey: key, queryFn: () => api<View[]>(`/me/saved-views?path=${encodeURIComponent(path)}`), enabled: !isCustomer, staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  if (isCustomer) return null;
  const current = params.toString();
  const views = q.data ?? [];
  const same = (v: View) => new URLSearchParams(v.query).toString() === current;
  const canSave = current !== '' && !views.some(same);
  if (views.length === 0 && !canSave) return null;

  const save = async () => {
    setBusy(true);
    try {
      qc.setQueryData(key, await post<View[]>('/me/saved-views', { name, path, query: current }));
      toast.success(t('saved'));
      setOpen(false);
      setName('');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (v: View) => {
    try {
      qc.setQueryData(key, await post<View[]>(`/me/saved-views/${v.id}/delete`, {}));
      toast.success(t('deleted'));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden" data-testid="saved-views">
      {views.map((v) => {
        const active = same(v);
        return (
          <span key={v.id} className={cn('inline-flex h-9 max-w-full items-center rounded-full border text-sm', active ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface')}>
            <Link href={`${v.path}?${v.query}`} className="flex min-w-0 items-center gap-1.5 ps-3 pe-1 font-medium" aria-current={active ? 'page' : undefined}>
              <Bookmark className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{v.name}</span>
            </Link>
            <button type="button" onClick={() => remove(v)} aria-label={t('delete', { name: v.name })} title={t('delete', { name: v.name })} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:text-danger">
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        );
      })}
      {canSave && (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="saved-views-save">
          <BookmarkPlus className="size-4" aria-hidden />
          {t('save')}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(o) => !busy && setOpen(o)}
        icon={<BookmarkPlus />}
        title={t('saveTitle')}
        description={t('saveText')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button onClick={save} disabled={busy || !name.trim()}>
              {tc('save')}
            </Button>
          </>
        }
      >
        <Field label={t('name')} required>
          {(id) => <Input id={id} value={name} maxLength={40} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}
