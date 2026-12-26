'use client';
import { SAVED_VIEW_PATHS, type SavedViewPath } from '@artlift/shared';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkPlus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { navVersion, subscribeNav } from '@/lib/nav-stack';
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

const viewsKey = (path: SavedViewPath) => ['saved-views', path];
const fetchViews = (path: SavedViewPath) => api<View[]>(`/me/saved-views?path=${encodeURIComponent(path)}`);
/** Adreste kalıp görünüme girmeyen anahtarlar: "yeni kayıt" penceresi ve açık görev. */
const TRANSIENT = ['new', 'task'];
const clean = (query: string) => {
  const p = new URLSearchParams(query);
  TRANSIENT.forEach((k) => p.delete(k));
  return p.toString();
};

let pending: { path: string; query: string } | null = null;
/**
 * Kayıtlı görünüme dokunuldu. Listeler süzgeci yalnız açılışta adresten okur; zaten o listedeyken görünüme geçilirse
 * adres değişip liste eski süzgeçte kalıyordu. Adres yerine oturunca sayfa bir kez yeniden kurulur (SavedViewScope).
 */
function openView(v: Pick<View, 'path' | 'query'>) {
  pending = window.location.pathname === v.path && clean(window.location.search) !== clean(v.query) ? { path: v.path, query: clean(v.query) } : null;
}

/** Panel kabuğunda sayfa gövdesini sarar (bkz. openView). */
export function SavedViewScope({ children }: { children: ReactNode }) {
  const version = useSyncExternalStore(subscribeNav, navVersion, () => 0);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!pending) return;
    if (window.location.pathname !== pending.path) pending = null;
    else if (clean(window.location.search) === pending.query) {
      pending = null;
      setN((x) => x + 1);
    }
  }, [version]);
  return <Fragment key={n}>{children}</Fragment>;
}

/** Hızlı menüdeki "Kayıtlı görünümler" bölümü: kişinin açabildiği listelerin bütün görünümleri. Yalnız menü açıkken sorulur. */
export function QuickSavedViews({ hrefs, onPick }: { /** Kişinin menüsünde açık olan sayfalar. */ hrefs: string[]; onPick: () => void }) {
  const t = useTranslations('savedViews');
  const paths = SAVED_VIEW_PATHS.filter((p) => hrefs.includes(p));
  const results = useQueries({ queries: paths.map((p) => ({ queryKey: viewsKey(p), queryFn: () => fetchViews(p), staleTime: 5 * 60_000 })) });
  const views = results.flatMap((r) => r.data ?? []);
  if (!views.length) return null;
  return (
    <section className="pt-4" data-testid="quick-saved-views">
      <h3 className="pb-2 text-xs font-semibold tracking-wider text-muted uppercase">{t('section')}</h3>
      <div className="flex flex-wrap gap-2">
        {views.map((v) => (
          <Link
            key={v.id}
            href={`${v.path}?${v.query}`}
            onClick={() => {
              openView(v);
              onPick();
            }}
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink hover:border-brand/40 hover:bg-brand-soft"
          >
            <Bookmark className="size-4 shrink-0 text-brand" aria-hidden />
            <span className="truncate">{v.name}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

export function SavedViews({
  path,
  offerSave = true,
}: {
  path: SavedViewPath;
  /** false: "Bu görünümü kaydet" önerilmez (ör. süzgeç zaten tek dokunuşsa; öneri satırı listeyi aşağı itmesin). */
  offerSave?: boolean;
}) {
  const t = useTranslations('savedViews');
  const tc = useTranslations('common');
  const isCustomer = useIsCustomer();
  // Adres doğrudan okunur: listeler süzgeci history.replaceState ile yazar ve Next bunu useSearchParams'a yansıtmaz
  // (düğme sayfa yenilenene kadar çıkmıyordu).
  const search = useSyncExternalStore(subscribeNav, () => window.location.search, () => '');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const key = viewsKey(path);
  const q = useQuery({ queryKey: key, queryFn: () => fetchViews(path), enabled: !isCustomer, staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  if (isCustomer) return null;
  const current = clean(search);
  const views = q.data ?? [];
  const same = (v: View) => new URLSearchParams(v.query).toString() === current;
  const canSave = offerSave && current !== '' && !views.some(same);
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
            <Link href={`${v.path}?${v.query}`} onClick={() => openView(v)} className="flex min-w-0 items-center gap-1.5 ps-3 pe-1 font-medium" aria-current={active ? 'page' : undefined}>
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
