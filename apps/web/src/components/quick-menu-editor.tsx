'use client';
import { isQuickPageItem, QUICK_ITEMS, QUICK_MAX_PAGES, QUICK_MAX_SECTIONS, QUICK_TITLE_MAX, resolveQuickMenu, type QuickMenuConfig } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, FilePlus2, GripVertical, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Dialog } from '@/components/ui/dialog';
import { Card, CardHeader } from '@/components/ui/misc';
import { Switch } from '@/components/ui/switch';
import { put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { meQueryKey, useMe } from '@/lib/session';
import type { Me } from '@/lib/types';
import { quickSectionTitle, useQuickCreate, type QuickAction } from './quick-create';
import type { QuickPage } from './quick-pages';

/**
 * Ayarlar > Hızlı menü (Cenk 23.12): Hızlı oluştur menüsündeki maddeleri aç/kapat, kendi başlıklarını ekle, tutup
 * sürükleyerek (ya da oklarla) sırala. Düzen tek bir düz satır listesidir: başlık satırı + altındaki maddeler.
 * "Sayfa ekle" ile programdaki herhangi bir sayfa (Çekler, Personel...) ya da "yeni kayıt" eylemi madde olarak eklenir;
 * eklenen madde silinebilir, sabit maddeler yalnız kapatılır.
 * Değişiklik hemen hesaba kaydedilir (cihaz değişince de aynı). Alttaki sabit menü bu ayardan etkilenmez.
 */
type Row = { type: 'section'; id: string; title: string | null } | { type: 'item'; key: string; off: boolean };

const rowId = (r: Row) => (r.type === 'section' ? `s:${r.id}` : `i:${r.key}`);
const DEFAULT_SECTION = new Map(QUICK_ITEMS.map((i) => [i.key, i.section]));

function toRows(config: QuickMenuConfig | null | undefined, allowed: string[]): Row[] {
  return resolveQuickMenu(config, allowed).flatMap((s): Row[] => [{ type: 'section', id: s.id, title: s.title }, ...s.items.map((i): Row => ({ type: 'item', key: i.key, off: i.off }))]);
}

function toConfig(rows: Row[], hidden: Hidden = []): QuickMenuConfig {
  const sections: QuickMenuConfig['sections'] = [];
  for (const r of rows) {
    if (r.type === 'section') sections.push({ id: r.id, title: r.title, items: [] });
    else sections[sections.length - 1]?.items.push(r.off ? { key: r.key, off: true } : { key: r.key });
  }
  // İzni şimdilik kalkmış eklenen sayfalar kayıtta korunur (izin geri gelince yerinde görünür).
  const placed = new Set(sections.flatMap((x) => x.items.map((i) => i.key)));
  for (const h of hidden) {
    if (placed.has(h.item.key)) continue;
    (sections.find((x) => x.id === h.section) ?? sections[0])?.items.push(h.item);
  }
  return { sections };
}

type Hidden = { section: string; item: { key: string; off?: boolean } }[];
/** Kayıtta olup kişinin şu an göremediği (izni kalkmış) sayfa maddeleri. */
function hiddenPages(config: QuickMenuConfig | null | undefined, allowed: Set<string>): Hidden {
  return (config?.sections ?? []).flatMap((s) => s.items.filter((i) => isQuickPageItem(i.key) && !allowed.has(i.key)).map((item) => ({ section: s.id, item })));
}

/** Başlık satırının bloğu (başlık + altındaki maddeler) [başlangıç, bitiş]. */
function blockOf(rows: Row[], start: number): [number, number] {
  let end = start;
  while (end + 1 < rows.length && rows[end + 1]!.type === 'item') end++;
  return [start, end];
}

/** [a,b] aralığını `before` konumunun (özgün dizinde) önüne taşır. */
function moveRange(rows: Row[], a: number, b: number, before: number): Row[] {
  if (before >= a && before <= b + 1) return rows;
  const block = rows.slice(a, b + 1);
  const rest = [...rows.slice(0, a), ...rows.slice(b + 1)];
  const at = before > b ? before - block.length : before;
  rest.splice(at, 0, ...block);
  return rest;
}

type Drag = { from: number; to: number; range: [number, number]; startY: number; startScroll: number; dy: number; pointerId: number };

export function QuickMenuEditor() {
  const t = useTranslations('quickMenu');
  const tq = useTranslations('quickCreate');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const me = useMe();
  const quick = useQuickCreate();
  const pages = useMemo(() => quick?.pages ?? [], [quick]);
  const actions = useMemo(
    () => new Map<string, QuickAction>([...(quick?.all ?? []), ...pages.map((p): QuickAction => ({ key: p.itemKey, href: p.href, icon: p.icon, label: p.label, page: true }))].map((a) => [a.key, a])),
    [quick, pages],
  );
  const allowed = useMemo(() => [...actions.keys()], [actions]);
  const [rows, setRows] = useState<Row[]>(() => toRows(me.user.quickMenu, allowed));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const hidden = useMemo(() => hiddenPages(me.user.quickMenu, new Set(allowed)), [me.user.quickMenu, allowed]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const focusAfter = useRef<{ id: string; action: string } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useId();

  // İzinler değişirse (ör. rol güncellendi) listede yalnız izinli maddeler kalsın.
  const allowedKey = allowed.join(',');
  useEffect(() => {
    setRows((r) => toRows(toConfig(r), allowed));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedKey]);

  useEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    focusAfter.current = null;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(f.id)}"] [data-action="${f.action}"]`);
    if (el && !(el as HTMLButtonElement).disabled) el.focus();
    else listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(f.id)}"] [data-action]`)?.focus();
  }, [rows]);

  const save = (menu: QuickMenuConfig | null, immediate = false) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setStatus('saving');
    // Hızlı oluştur hemen yeni düzeni gösterir; kayıt arkadan gider (hata olursa sunucudaki düzen geri gelir).
    qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, quickMenu: menu } } : m));
    const run = async () => {
      try {
        const res = await put<{ quickMenu: QuickMenuConfig | null }>('/me/quick-menu', { menu });
        qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, quickMenu: res.quickMenu } } : m));
        setStatus('saved');
      } catch (e) {
        setStatus('idle');
        toast.error(errorText(e));
        void qc.invalidateQueries({ queryKey: meQueryKey });
      }
    };
    if (immediate) void run();
    else saveTimer.current = setTimeout(() => void run(), 400);
  };
  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), []);

  const update = (next: Row[], focus?: { id: string; action: string }) => {
    focusAfter.current = focus ?? null;
    setRows(next);
    save(toConfig(next, hidden));
  };

  const sectionCount = rows.filter((r) => r.type === 'section').length;
  const titleOf = (r: Extract<Row, { type: 'section' }>) => quickSectionTitle(r, tq);
  const labelOf = (key: string) => actions.get(key)?.label ?? key;

  // --- Oklarla taşıma (klavye ve ekran okuyucu; sürüklemenin erişilebilir karşılığı) ---
  const canUp = (i: number) => (rows[i]!.type === 'item' ? i >= 2 : i > 0);
  const canDown = (i: number) => (rows[i]!.type === 'item' ? i < rows.length - 1 : blockOf(rows, i)[1] < rows.length - 1);
  const moveUp = (i: number) => {
    const r = rows[i]!;
    if (!canUp(i)) return;
    if (r.type === 'item') return update(moveRange(rows, i, i, i - 1), { id: rowId(r), action: 'up' });
    let prev = i - 1;
    while (prev > 0 && rows[prev]!.type === 'item') prev--;
    const [a, b] = blockOf(rows, i);
    update(moveRange(rows, a, b, prev), { id: rowId(r), action: 'up' });
  };
  const moveDown = (i: number) => {
    const r = rows[i]!;
    if (!canDown(i)) return;
    if (r.type === 'item') return update(moveRange(rows, i, i, i + 2), { id: rowId(r), action: 'down' });
    const [a, b] = blockOf(rows, i);
    const [, nb] = blockOf(rows, b + 1);
    update(moveRange(rows, a, b, nb + 1), { id: rowId(r), action: 'down' });
  };

  const toggle = (i: number) => {
    const r = rows[i]!;
    if (r.type !== 'item') return;
    update(rows.map((x, j) => (j === i ? { ...r, off: !r.off } : x)));
  };

  const removeSection = (i: number) => {
    const r = rows[i]!;
    if (r.type !== 'section' || !r.id.startsWith('c-')) return;
    const [a, b] = blockOf(rows, i);
    const moved = rows.slice(a + 1, b + 1) as Extract<Row, { type: 'item' }>[];
    let next = [...rows.slice(0, a), ...rows.slice(b + 1)];
    // Maddeler varsayılan başlıklarının sonuna döner (açık/kapalı durumu korunur).
    for (const m of moved) {
      const home = DEFAULT_SECTION.get(m.key) ?? 'main';
      const h = next.findIndex((x) => x.type === 'section' && x.id === home);
      const [, end] = blockOf(next, h);
      next = [...next.slice(0, end + 1), m, ...next.slice(end + 1)];
    }
    update(next);
    toast.success(t('sectionDeleted', { name: titleOf(r) }));
  };

  const pageCount = rows.filter((r) => r.type === 'item' && isQuickPageItem(r.key)).length + hidden.length;
  const added = new Set(rows.flatMap((r) => (r.type === 'item' ? [r.key] : [])));
  /** Sayfa ekle: ilk başlığın sonuna açık olarak eklenir (Hızlı oluştur'da en üstte görünür). */
  const addPage = (p: QuickPage) => {
    if (added.has(p.itemKey) || pageCount >= QUICK_MAX_PAGES) return;
    setPicking(false);
    const [, end] = blockOf(rows, 0);
    const next: Row[] = [...rows.slice(0, end + 1), { type: 'item', key: p.itemKey, off: false }, ...rows.slice(end + 1)];
    update(next, { id: `i:${p.itemKey}`, action: 'remove' });
    toast.success(t('pageAdded', { name: p.label }));
  };
  const removePage = (i: number) => {
    const r = rows[i]!;
    if (r.type !== 'item' || !isQuickPageItem(r.key)) return;
    const next = rows.filter((_, j) => j !== i);
    const neighbour = next[Math.min(i, next.length - 1)];
    update(next, neighbour ? { id: rowId(neighbour), action: neighbour.type === 'item' && isQuickPageItem(neighbour.key) ? 'remove' : 'up' } : undefined);
    toast.success(t('pageRemoved', { name: labelOf(r.key) }));
  };

  const rename = (i: number, title: string) => {
    const r = rows[i]!;
    if (r.type !== 'section') return;
    const clean = title.trim();
    setRenaming(null);
    // Sistem başlığında boş ad varsayılan ada döner; kişisel başlık adsız olamaz.
    if (!clean && r.id.startsWith('c-')) return;
    update(rows.map((x, j) => (j === i ? { ...r, title: clean || null } : x)), { id: rowId(r), action: 'rename' });
  };

  const addSection = (title: string) => {
    const clean = title.trim();
    if (!clean) return;
    setAdding(false);
    const id = `c-${Date.now().toString(36)}${Math.floor(Math.random() * 36 * 36).toString(36)}`.slice(0, 18);
    update([{ type: 'section', id, title: clean }, ...rows], { id: `s:${id}`, action: 'down' });
  };

  const reset = () => {
    setRenaming(null);
    setAdding(false);
    setRows(toRows(null, allowed));
    save(null, true);
    toast.success(t('resetDone'));
  };

  // --- Tutup sürükleme (parmak ve fare; Pointer Events) ---
  const rowEls = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
  const targetFor = (d: Drag, y: number): number => {
    const els = rowEls();
    const [a, b] = d.range;
    const r = rows[d.from]!;
    if (r.type === 'item') {
      // Bırakılan yer: imlecin geçtiği satırların ortasına göre; ilk başlığın üstüne bırakılamaz.
      let to = rows.length;
      for (let j = 0; j < els.length; j++) {
        if (j >= a && j <= b) continue;
        const box = els[j]!.getBoundingClientRect();
        if (y < box.top + box.height / 2) {
          to = j;
          break;
        }
      }
      return Math.max(1, to);
    }
    // Başlık bloğu yalnız blok sınırlarına bırakılır.
    const starts = rows.map((x, j) => (x.type === 'section' && (j < a || j > b) ? j : -1)).filter((j) => j >= 0);
    let to = rows.length;
    for (const s of starts) {
      const [, e] = blockOf(rows, s);
      const top = els[s]!.getBoundingClientRect().top;
      const bottom = els[e]!.getBoundingClientRect().bottom;
      if (y < (top + bottom) / 2) {
        to = s;
        break;
      }
    }
    return to;
  };

  const onGripDown = (i: number) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const range = rows[i]!.type === 'item' ? ([i, i] as [number, number]) : blockOf(rows, i);
    setDrag({ from: i, to: i, range, startY: e.clientY, startScroll: window.scrollY, dy: 0, pointerId: e.pointerId });
  };
  const onGripMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Ekranın kenarına yaklaşınca sayfa kayar (uzun listede telefonda yukarı/aşağı taşımak için).
    if (e.clientY < 90) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - 110) window.scrollBy(0, 12);
    const dy = e.clientY - drag.startY + (window.scrollY - drag.startScroll);
    setDrag({ ...drag, dy, to: targetFor(drag, e.clientY) });
  };
  const onGripUp = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    setDrag(null);
    if (Math.abs(d.dy) < 4) return;
    const next = moveRange(rows, d.range[0], d.range[1], d.to);
    if (next !== rows) update(next);
  };

  const dragging = (j: number) => !!drag && j >= drag.range[0] && j <= drag.range[1];
  const indicatorAt = drag && !(drag.to >= drag.range[0] && drag.to <= drag.range[1] + 1) ? drag.to : null;

  const grip = (i: number, name: string) => (
    <span
      aria-hidden
      title={t('drag', { name })}
      data-testid="quick-grip"
      onPointerDown={onGripDown(i)}
      onPointerMove={onGripMove}
      onPointerUp={onGripUp}
      onPointerCancel={() => setDrag(null)}
      className="flex h-11 w-8 shrink-0 cursor-grab touch-none items-center justify-center text-muted active:cursor-grabbing"
    >
      <GripVertical className="size-5" />
    </span>
  );
  const arrows = (i: number, name: string) => (
    <>
      <button type="button" data-action="up" disabled={!canUp(i)} onClick={() => moveUp(i)} aria-label={t('moveUp', { name })} className={ICON_BTN}>
        <ChevronUp className="size-5" aria-hidden />
      </button>
      <button type="button" data-action="down" disabled={!canDown(i)} onClick={() => moveDown(i)} aria-label={t('moveDown', { name })} className={ICON_BTN}>
        <ChevronDown className="size-5" aria-hidden />
      </button>
    </>
  );

  return (
    <Card>
      <CardHeader
        title={t('listTitle')}
        description={t('hint')}
        actions={
          <span id={live} role="status" aria-live="polite" className="text-[13px] text-muted">
            {status === 'saving' ? t('saving') : status === 'saved' ? t('saved') : ''}
          </span>
        }
      />
      <div className="flex flex-wrap gap-2 px-4 pt-4">
        <Button size="sm" onClick={() => setPicking(true)} disabled={pageCount >= QUICK_MAX_PAGES || !pages.length} data-testid="quick-add-page">
          <FilePlus2 className="size-4" aria-hidden />
          {t('addPage')}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setAdding(true)} disabled={adding || sectionCount >= QUICK_MAX_SECTIONS}>
          <Plus className="size-4" aria-hidden />
          {t('addSection')}
        </Button>
        <Button variant="ghost" size="sm" onClick={reset}>
          <RotateCcw className="size-4" aria-hidden />
          {t('reset')}
        </Button>
        {sectionCount >= QUICK_MAX_SECTIONS && <p className="w-full text-[13px] text-muted">{t('tooMany', { max: QUICK_MAX_SECTIONS })}</p>}
        {pageCount >= QUICK_MAX_PAGES && <p className="w-full text-[13px] text-muted">{t('tooManyPages', { max: QUICK_MAX_PAGES })}</p>}
      </div>
      <PagePicker open={picking} onOpenChange={setPicking} pages={pages} added={added} onPick={addPage} />
      {adding && (
        <div className="px-4 pt-3">
          <TitleForm label={t('sectionName')} initial={t('sectionNameExample')} onSave={addSection} onCancel={() => setAdding(false)} />
        </div>
      )}
      <ol ref={listRef} className="flex flex-col p-4 pt-3" aria-label={t('listTitle')} data-testid="quick-menu-list">
        {rows.map((r, i) => {
          const id = rowId(r);
          const indicator = indicatorAt === i && <li aria-hidden className="-my-px h-0.5 rounded bg-brand" />;
          const style = dragging(i) ? { transform: `translateY(${drag!.dy}px)` } : undefined;
          const lifted = dragging(i) && 'relative z-10 bg-surface shadow-lg ring-1 ring-brand/30';
          if (r.type === 'section') {
            const name = titleOf(r);
            const custom = r.id.startsWith('c-');
            const [, end] = blockOf(rows, i);
            const empty = end === i;
            return (
              <FragmentRow key={id} indicator={indicator}>
                <li data-row={id} data-testid="quick-menu-section" style={style} className={cn('mt-3 rounded-lg bg-canvas first:mt-0', lifted)}>
                  {renaming === id ? (
                    <div className="p-2">
                      <TitleForm label={t('sectionName')} initial={name} onSave={(v) => rename(i, v)} onCancel={() => setRenaming(null)} />
                    </div>
                  ) : (
                    <div className="flex min-h-12 items-center gap-0.5 pe-1">
                      {grip(i, name)}
                      <h3 className="min-w-0 flex-1 truncate ps-0.5 text-sm font-semibold text-ink">{name}</h3>
                      <button type="button" data-action="rename" onClick={() => setRenaming(id)} aria-label={t('rename', { name })} className={ICON_BTN}>
                        <Pencil className="size-4" aria-hidden />
                      </button>
                      {custom && (
                        <button type="button" data-action="delete" onClick={() => removeSection(i)} aria-label={t('deleteSection', { name })} className={cn(ICON_BTN, 'hover:text-danger')}>
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      )}
                      {arrows(i, name)}
                    </div>
                  )}
                  {empty && <p className="px-3 pb-2.5 text-[13px] text-muted">{t('emptySection')}</p>}
                </li>
              </FragmentRow>
            );
          }
          const a = actions.get(r.key);
          const name = labelOf(r.key);
          return (
            <FragmentRow key={id} indicator={indicator}>
              <li data-row={id} data-testid="quick-menu-item" style={style} className={cn('flex min-h-14 items-center gap-1 border-b border-line pe-0.5 last:border-b-0', lifted)}>
                {grip(i, name)}
                {a && <ItemIcon a={a} off={r.off} />}
                <span className={cn('min-w-0 flex-1 ps-1', r.off && 'opacity-55')}>
                  <span className="line-clamp-2 block text-sm leading-5 font-medium break-words">{name}</span>
                  {a?.hint && <span className="block truncate text-[12px] text-muted">{a.hint}</span>}
                  {a?.page && <span className="block truncate text-[12px] text-muted">{t('pageBadge')}</span>}
                </span>
                {a?.page && (
                  <button type="button" data-action="remove" onClick={() => removePage(i)} aria-label={t('removePage', { name })} className={cn(ICON_BTN, 'size-9 hover:text-danger')}>
                    <X className="size-4.5" aria-hidden />
                  </button>
                )}
                <Switch checked={!r.off} onChange={() => toggle(i)} label={name} />
                {arrows(i, name)}
              </li>
            </FragmentRow>
          );
        })}
        {indicatorAt === rows.length && <li aria-hidden className="h-0.5 rounded bg-brand" />}
      </ol>
    </Card>
  );
}

const ICON_BTN =
  'flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand/25 disabled:opacity-30 disabled:hover:bg-transparent';

function FragmentRow({ indicator, children }: { indicator: ReactNode; children: ReactNode }) {
  return (
    <>
      {indicator}
      {children}
    </>
  );
}

/** Sayfa seçici: programdaki tüm izinli sayfalar ve "yeni kayıt" eylemleri, menü gruplarıyla ve aramayla. */
function PagePicker({ open, onOpenChange, pages, added, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; pages: QuickPage[]; added: Set<string>; onPick: (p: QuickPage) => void }) {
  const t = useTranslations('quickMenu');
  const tn = useTranslations('nav');
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  const needle = fold(q.trim());
  const groups = useMemo(() => {
    const hits = pages.filter((p) => !needle || fold(p.label).includes(needle) || fold(p.parent ?? '').includes(needle) || fold(tn(`group.${p.group}` as 'group.general')).includes(needle));
    const out: { key: string; items: QuickPage[] }[] = [];
    for (const p of hits) {
      const g = out.find((x) => x.key === p.group);
      if (g) g.items.push(p);
      else out.push({ key: p.group, items: [p] });
    }
    return out;
  }, [pages, needle, tn]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('pickerTitle')}
      description={t('pickerHint')}
      icon={<FilePlus2 />}
      size="md"
      subheader={
        <label className="relative block">
          <span className="sr-only">{t('pickerSearch')}</span>
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('pickerSearch')} className="ps-9" data-testid="quick-page-search" autoFocus />
        </label>
      }
    >
      {groups.length ? (
        <div className="-my-2 flex flex-col gap-3" data-testid="quick-page-picker">
          {groups.map((g) => (
            <section key={g.key} role="group" aria-label={tn(`group.${g.key}` as 'group.general')}>
              <h3 className="pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">{tn(`group.${g.key}` as 'group.general')}</h3>
              <ul className="flex flex-col">
                {g.items.map((p) => {
                  const done = added.has(p.itemKey);
                  return (
                    <li key={p.itemKey}>
                      <button
                        type="button"
                        disabled={done}
                        onClick={() => onPick(p)}
                        data-testid="quick-page-option"
                        className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-start transition-colors hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
                      >
                        <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4', done && 'opacity-50')}>
                          <p.icon />
                        </span>
                        <span className={cn('min-w-0 flex-1', done && 'opacity-60')}>
                          <span className="block truncate text-sm font-medium text-ink">{p.label}</span>
                          {p.parent && <span className="block truncate text-[12px] text-muted">{p.parent}</span>}
                        </span>
                        {done ? (
                          <span className="flex items-center gap-1 text-[12px] text-muted">
                            <Check className="size-4" aria-hidden />
                            {t('pickerAdded')}
                          </span>
                        ) : (
                          <Plus className="size-5 shrink-0 text-brand" aria-hidden />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="py-6 text-center text-sm text-muted">{t('pickerEmpty')}</p>
      )}
    </Dialog>
  );
}

const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{Diacritic}/gu, '');

function ItemIcon({ a, off }: { a: QuickAction; off: boolean }) {
  return (
    <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', a.tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand', off && 'opacity-50')}>
      <a.icon />
    </span>
  );
}

function TitleForm({ label, initial, onSave, onCancel }: { label: string; initial: string; onSave: (v: string) => void; onCancel: () => void }) {
  const t = useTranslations('quickMenu');
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <Field label={label}>{(id, d) => <Input id={id} aria-describedby={d} ref={ref} value={value} maxLength={QUICK_TITLE_MAX} onChange={(e) => setValue(e.target.value)} />}</Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!value.trim()}>
          {t('saveTitle')}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
