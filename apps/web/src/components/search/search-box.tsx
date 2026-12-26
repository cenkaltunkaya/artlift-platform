'use client';
import { ChevronRight, Clock, CornerDownLeft, Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/session';
import { pushRecent, readRecent, type Recent } from './recent';
import { KIND_ICON, useSearch, type Group, type Hit } from './use-search';

/**
 * Arama kutusunun durumu: yazı, sonuçlar, klavyeyle seçim. Kutu ile sonuç listesi ayrı çizilir (telefonda kutu altta,
 * sonuçlar üstte). `onClose` sonuç açılınca çağrılır.
 */
export function useSearchBox(onClose: () => void) {
  const userId = useMe().user.id;
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [recent, setRecent] = useState<Recent[]>([]);
  useEffect(() => setRecent(readRecent(userId)), [userId]);
  const { q, groups: found, loading, ready, failed } = useSearch(text);

  // Kutu boşken "Son açtıklarım" (bu tarayıcıda, son 8 kayıt).
  const groups: Group[] = text.trim()
    ? found
    : recent.length
      ? [{ key: 'recent', hits: recent.map((r) => ({ id: r.href, href: r.href, icon: KIND_ICON[r.kind] ?? Clock, title: r.title, meta: r.meta })) }]
      : [];
  const count = groups.reduce((n, g) => n + g.hits.length, 0);
  const active = Math.min(cursor, Math.max(count - 1, 0));
  useEffect(() => setCursor(0), [q]);

  const open = (g: Group, h: Hit, e: MouseEvent) => {
    // Yalnız kayıtlar hatırlanır (sayfa ve hızlı oluştur sonuçları değil); son açılan en üstte.
    const kind = g.key === 'recent' ? recent.find((r) => r.href === h.href)?.kind : g.key === 'archived' ? h.id.split('-')[0] : g.key;
    if (kind && KIND_ICON[kind]) pushRecent(userId, kind, h);
    // Bulunulan sayfaya başka aramayla gidiliyorsa sayfa baştan açılır (liste süzgecini yalnız açılışta okur).
    const to = new URL(h.href, location.origin);
    if (to.pathname === location.pathname && (to.search || to.hash) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      location.assign(h.href);
      if (to.search === location.search) location.reload();
    }
    onClose();
  };

  // Enter: sonuçlar henüz gelmediyse gelince ilkini açar (yazıp hemen "Ara"ya basan bekletilmez, yanlış kayda da gitmez).
  const pressed = useRef(false);
  const launch = (i: number) => document.getElementById(`gs-${i}`)?.click();
  useEffect(() => {
    if (!pressed.current || loading) return;
    pressed.current = false;
    if (count) launch(0);
  }, [loading, count]);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor(Math.min(active + 1, count - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor(Math.max(active - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (loading) pressed.current = true;
      else if (count) launch(active);
    } else pressed.current = false;
  };
  return { text, setText, q, groups, count, active, setCursor, loading, ready, failed, onKeyDown, open };
}
export type SearchBox = ReturnType<typeof useSearchBox>;

export function SearchInput({ box, inputRef, autoFocus, placeholder, onFocus, className }: { box: SearchBox; inputRef?: Ref<HTMLInputElement>; autoFocus?: boolean; placeholder?: string; onFocus?: () => void; className?: string }) {
  const t = useTranslations('search');
  return (
    <input
      ref={inputRef}
      autoFocus={autoFocus}
      value={box.text}
      onChange={(e) => box.setText(e.target.value)}
      onKeyDown={box.onKeyDown}
      onFocus={onFocus}
      placeholder={placeholder ?? t('placeholder')}
      aria-label={t('title')}
      role="combobox"
      aria-expanded={box.count > 0}
      aria-controls="global-search-list"
      aria-activedescendant={box.count ? `gs-${box.active}` : undefined}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="search"
      className={cn('min-w-0 flex-1 bg-transparent text-base outline-none', className)}
    />
  );
}

/** Kategorilere ayrılmış sonuçlar. `dark`: telefondaki karartılmış ekran (her temada koyu zemin). */
export function SearchResults({ box, dark = false, className }: { box: SearchBox; dark?: boolean; className?: string }) {
  const t = useTranslations('search');
  const listRef = useRef<HTMLDivElement>(null);
  const { groups, count, active, loading, ready, failed, q, text } = box;
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [q]);
  const typed = !!text.trim();
  const single = typed && !loading && count === 1;
  const note = cn('px-3 py-8 text-center text-sm', dark ? 'text-white/65' : 'text-muted');
  let index = -1;
  return (
    <div ref={listRef} id="global-search-list" role="listbox" aria-label={t('results')} aria-busy={loading} className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain p-2', className)}>
      {!typed && !count && <p className={note}>{t('hint')}</p>}
      {typed && !loading && !ready && !count && <p className={note}>{t('minLength')}</p>}
      {ready && !loading && !count && <p className={note}>{failed ? t('failed') : t('empty', { query: q })}</p>}
      {typed && loading && !count && (
        <div aria-hidden className="space-y-2 p-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={cn('h-12 animate-pulse rounded-lg', dark ? 'bg-white/[0.06]' : 'bg-canvas')} />
          ))}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.key} role="group" aria-label={t(`group.${g.key}`)} className="pb-1">
          <div className={cn('flex items-baseline justify-between gap-3 px-3 pt-2.5 pb-1 text-xs font-semibold', dark ? 'text-white/60' : 'text-muted')}>
            <span>{t(`group.${g.key}`)}</span>
            {g.all && (
              <Link href={g.all} prefetch={false} onClick={(e) => box.open({ key: 'pages', hits: [] }, { id: g.key, href: g.all!, icon: Search, title: g.key }, e)} className={cn('tap-44 font-medium', dark ? 'text-white/85' : 'text-brand hover:underline')}>
                {t('all')}
              </Link>
            )}
          </div>
          {g.hits.map((h) => {
            index += 1;
            const i = index;
            const on = i === active;
            return (
              <Link
                key={`${g.key}-${h.id}`}
                id={`gs-${i}`}
                href={h.href}
                prefetch={false}
                role="option"
                aria-selected={on}
                data-active={on}
                tabIndex={-1}
                onMouseMove={() => box.setCursor(i)}
                onClick={(e) => box.open(g, h, e)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3',
                  dark ? 'min-h-13 py-2 active:bg-white/10' : cn('py-2', on ? 'bg-brand-soft' : 'hover:bg-canvas'),
                  dark && single && 'bg-white/[0.08] py-4',
                )}
              >
                <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', dark ? (single ? 'bg-brand text-on-brand' : 'bg-white/10 text-white/80') : on ? 'bg-brand text-on-brand' : 'bg-canvas text-muted')}>
                  <h.icon />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-sm font-medium', dark ? 'text-white' : 'text-ink')}>{h.title}</span>
                  {h.meta && <span className={cn('block truncate text-note', dark ? 'text-white/60' : 'text-muted')}>{h.meta}</span>}
                </span>
                {dark ? <ChevronRight aria-hidden className="size-4 shrink-0 text-white/40" /> : on && <CornerDownLeft aria-hidden className="hidden size-4 shrink-0 text-brand sm:block" />}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * Telefonda ekranın altındaki arama çubuğu: kutu, silme düğmesi ve en sağda (başparmağın altında) büyüteç ya da Vazgeç.
 * `on` arama açıkken true'dur.
 */
export function BottomSearchBar({ box, on, autoFocus, onStart, onCancel }: { box: SearchBox; on: boolean; autoFocus?: boolean; onStart?: () => void; onCancel: () => void }) {
  const t = useTranslations('search');
  const input = useRef<HTMLInputElement>(null);
  return (
    <div role="search" className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-night px-3 py-2">
      <div className="flex h-12 min-w-0 flex-1 items-center rounded-xl bg-white/10 ps-4 focus-within:ring-2 focus-within:ring-white/40">
        <SearchInput box={box} inputRef={input} autoFocus={autoFocus} placeholder={t('placeholderShort')} onFocus={onStart} className="h-12 text-white outline-none placeholder:text-white/60" />
        {box.loading && box.text && <span aria-hidden className="me-1 size-4 shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-white" />}
        {box.text ? (
          <button
            type="button"
            onClick={() => {
              box.setText('');
              input.current?.focus();
            }}
            aria-label={t('clear')}
            className="flex size-11 shrink-0 items-center justify-center text-white/70"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : (
          !on && (
            <button type="button" onClick={() => input.current?.focus()} aria-label={t('start')} className="me-1 flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand">
              <Search className="size-5" aria-hidden />
            </button>
          )
        )}
      </div>
      {on && (
        <button type="button" onClick={onCancel} className="h-12 shrink-0 px-1.5 text-sm font-medium text-white/85">
          {t('cancel')}
        </button>
      )}
    </div>
  );
}
