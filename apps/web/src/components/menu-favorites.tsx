'use client';
import { MENU_FAVORITES_MAX, type QuickPageKey } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { meQueryKey, useMe } from '@/lib/session';
import type { Me } from '@/lib/types';
import { MenuIconBox, MenuTile } from './menu-tile';
import { useQuickPages, type QuickPage } from './quick-pages';

/**
 * Telefon menüsünün üstündeki "Sık kullandıklarım" (Cenk 26.12.2026): kişi kendi belirler. Bir simgeye basılı tutunca ya
 * da "Düzenle"ye basınca iPhone ana ekranındaki gibi düzenleme açılır: köşedeki eksi siler, artı yeni sayfa ekler,
 * simge parmakla sürüklenip sıralanır (klavyede oklarla). Her değişiklik hemen hesaba kaydedilir.
 */

/** Kişi kendi listesini yapana kadar görünen ilk 8 izinli sayfa. */
const DEFAULTS: QuickPageKey[] = ['dashboard', 'faults', 'maintenance', 'staffApprovals', 'customers', 'quotes', 'elevators', 'me', 'workOrders', 'tasks', 'calendar', 'contacts', 'payments', 'materials'];
const DEFAULT_COUNT = 8;
const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE = 10;

export function useMenuFavorites() {
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const pages = useQuickPages();
  const byKey = useMemo(() => new Map<string, QuickPage>(pages.map((p) => [p.key, p])), [pages]);
  const saved = me.user.menuFavorites ?? null;
  const keys = saved ?? DEFAULTS.filter((k) => byKey.has(k)).slice(0, DEFAULT_COUNT);
  const items = keys.map((k) => byKey.get(k)).filter((p): p is QuickPage => !!p);
  // İzni şimdilik kalkmış sayfalar listede görünmez ama kayıtta durur (izin geri gelince yerine döner).
  const hidden = keys.filter((k) => !byKey.has(k));
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const save = (next: QuickPageKey[]) => {
    const favorites = [...next, ...hidden];
    const show = (v: QuickPageKey[] | null) => qc.setQueryData<Me>(meQueryKey, (m) => (m ? { ...m, user: { ...m.user, menuFavorites: v } } : m));
    show(favorites);
    // Art arda değişiklikler sırayla gider; son yapılan hep en son kaydedilir.
    queue.current = queue.current.then(async () => {
      try {
        await put('/me/menu-favorites', { favorites });
      } catch (e) {
        toast.error(errorText(e));
        await qc.invalidateQueries({ queryKey: meQueryKey });
      }
    });
  };
  return { items, pages, full: keys.length >= MENU_FAVORITES_MAX, save };
}

type Drag = { key: QuickPageKey; order: QuickPageKey[]; x: number; y: number; startX: number; startY: number; moved: boolean; pointerId: number };

export function MenuFavorites({ fav, editing, onEdit, onAdd, currentHref, countOf, onNavigate }: { fav: ReturnType<typeof useMenuFavorites>; editing: boolean; onEdit: (on: boolean) => void; onAdd: () => void; currentHref?: string; countOf: (href: string) => number; onNavigate: () => void }) {
  const t = useTranslations('nav.favorites');
  const { items, save } = fav;
  const keys = items.map((i) => i.key);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const suppressClick = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);

  /** Görünen sıra: sürüklerken elemanların yeri DOM'da değişmez (parmak takibi kopmasın), yalnız `order` değişir. */
  const shown = drag?.order ?? keys;

  const move = (key: QuickPageKey, to: number) => {
    const rest = keys.filter((k) => k !== key);
    save([...rest.slice(0, to), key, ...rest.slice(to)]);
  };
  const onDragMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const { clientX: x, clientY: y } = e;
    const moved = drag.moved || Math.hypot(x - drag.startX, y - drag.startY) > 6;
    let order = drag.order;
    if (moved)
      for (const el of list.current?.querySelectorAll<HTMLElement>('[data-fav]') ?? []) {
        const over = el.dataset.fav as QuickPageKey;
        const b = el.getBoundingClientRect();
        if (over === drag.key || x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
        const to = order.indexOf(over);
        const rest = order.filter((k) => k !== drag.key);
        order = [...rest.slice(0, to), drag.key, ...rest.slice(to)];
        break;
      }
    setDrag({ ...drag, x, y, moved, order });
  };
  const endDrag = (commit: boolean) => {
    if (!drag) return;
    if (commit && drag.moved && drag.order.join() !== keys.join()) save(drag.order);
    setDrag(null);
  };
  const lifted = drag?.moved ? items.find((i) => i.key === drag.key) : undefined;

  return (
    <section aria-label={t('title')} data-testid="menu-favorites" data-editing={editing || undefined}>
      <div className="flex h-11 items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('title')}</h2>
        <button type="button" onClick={() => onEdit(!editing)} className={cn('-me-2 h-11 rounded-lg px-2 text-sm text-brand active:opacity-60', editing && 'font-semibold')}>
          {editing ? t('done') : t('edit')}
        </button>
      </div>
      <ul ref={list} data-record-menu className="grid grid-cols-4 gap-x-2 gap-y-4 pt-1 [[data-compact]_&]:gap-y-2.5">
        {items.map((p) => {
          const style: CSSProperties = { order: shown.indexOf(p.key) };
          if (!editing)
            return (
              <li
                key={p.key}
                className="min-w-0"
                onPointerDown={(e) => {
                  cancelPress();
                  if (e.button !== 0) return;
                  press.current = {
                    x: e.clientX,
                    y: e.clientY,
                    timer: setTimeout(() => {
                      press.current = null;
                      suppressClick.current = Date.now() + 900;
                      navigator.vibrate?.(12);
                      onEdit(true);
                    }, LONG_PRESS_MS),
                  };
                }}
                onPointerMove={(e) => {
                  const s = press.current;
                  if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > MOVE_TOLERANCE) cancelPress();
                }}
                onPointerUp={cancelPress}
                onPointerCancel={cancelPress}
                onContextMenu={(e) => e.preventDefault()}
              >
                <MenuTile href={p.href} icon={p.icon} label={p.label} active={p.href === currentHref} count={countOf(p.href)} onClick={onNavigate} />
              </li>
            );
          const step = (e: KeyboardEvent) => {
            const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -4 : e.key === 'ArrowDown' ? 4 : 0;
            if (!d) return;
            e.preventDefault();
            move(p.key, Math.max(0, Math.min(keys.length - 1, keys.indexOf(p.key) + d)));
          };
          return (
            <li key={p.key} data-fav={p.key} style={style} className={cn('relative min-w-0', drag?.moved && drag.key === p.key && 'opacity-30')}>
              <button
                type="button"
                aria-label={t('move', { name: p.label })}
                onKeyDown={step}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  setDrag({ key: p.key, order: keys, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, pointerId: e.pointerId });
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={onDragMove}
                onPointerUp={() => endDrag(true)}
                onPointerCancel={() => endDrag(false)}
                onContextMenu={(e) => e.preventDefault()}
                className="fav-wiggle flex w-full cursor-grab touch-none flex-col items-center gap-1.5 text-center"
              >
                <MenuIconBox icon={p.icon} />
                <span className="w-full text-xs leading-tight text-balance">{p.label}</span>
              </button>
              {/* Uzun basmadan kalkan parmağın tıklaması siliciye düşmesin. */}
              <button
                type="button"
                aria-label={t('remove', { name: p.label })}
                onClick={() => Date.now() > suppressClick.current && save(keys.filter((k) => k !== p.key))}
                // Dokunma alanı simgenin dışına doğru büyür; simgenin kendisi sürüklemeye kalır.
                className="absolute -top-5 start-[calc(50%-2.75rem)] flex size-9 items-end justify-end p-1"
              >
                <span className="flex size-6 items-center justify-center rounded-full bg-ink text-surface ring-2 ring-surface dark:ring-night">
                  <Minus className="size-4" strokeWidth={3} aria-hidden />
                </span>
              </button>
            </li>
          );
        })}
        {(editing || !items.length) && !fav.full && (
          <li className="min-w-0" style={{ order: MENU_FAVORITES_MAX }}>
            <button type="button" onClick={onAdd} className="flex w-full flex-col items-center gap-1.5 text-center text-brand active:opacity-60">
              <span className="flex size-13 items-center justify-center rounded-2xl border-2 border-dashed [[data-compact]_&]:size-11 border-brand/50">
                <Plus className="size-6" aria-hidden />
              </span>
              <span className="w-full text-xs leading-tight font-medium">{t('add')}</span>
            </button>
          </li>
        )}
      </ul>
      {editing && fav.full && <p className="pt-3 text-note text-muted">{t('full', { max: MENU_FAVORITES_MAX })}</p>}
      {lifted && (
        <div aria-hidden className="pointer-events-none fixed z-10 scale-110 drop-shadow-lg" style={{ left: drag!.x - liftedOffset(list.current).x, top: drag!.y - liftedOffset(list.current).y }}>
          <MenuIconBox icon={lifted.icon} />
        </div>
      )}
    </section>
  );
}

/** Sabit konum, dönüşümlü üst pencereye göre hesaplanır (menü alttan kayarak açılır); simge parmağın ortasında dursun. */
function liftedOffset(el: HTMLElement | null) {
  const host = el?.closest<HTMLElement>('[data-testid="phone-menu"]');
  const contained = host && getComputedStyle(host).transform !== 'none';
  const b = contained ? host.getBoundingClientRect() : { left: 0, top: 0 };
  return { x: b.left + 26, y: b.top + 26 };
}

/** Artıya basınca: listede olmayan izinli sayfalar, menüdeki bölüm başlıklarıyla. Dokunulan eklenir ve geri dönülür. */
export function FavoritePicker({ fav, onClose }: { fav: ReturnType<typeof useMenuFavorites>; onClose: () => void }): ReactNode {
  const t = useTranslations('nav.favorites');
  const tn = useTranslations('nav');
  const has = new Set(fav.items.map((i) => i.key));
  const groups = [...new Set(fav.pages.map((p) => p.group))].map((g) => ({ key: g, items: fav.pages.filter((p) => p.group === g && !has.has(p.key)) })).filter((g) => g.items.length);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <div className="sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4" data-testid="favorite-picker">
      <button ref={back} type="button" onClick={onClose} className="sticky top-0 z-10 -mx-4 flex h-13 w-[calc(100%+2rem)] items-center gap-1 bg-surface px-4 text-base font-semibold outline-none dark:bg-night">
        <ChevronLeft className="-ms-1.5 size-6 text-brand" aria-hidden />
        {t('pickerTitle')}
      </button>
      {groups.map((g) => (
        <section key={g.key} aria-label={tn(`group.${g.key}` as 'group.general')} className="pt-3">
          <h3 className="pb-3 text-note font-medium text-muted">{tn(`group.${g.key}` as 'group.general')}</h3>
          <ul className="grid grid-cols-4 gap-x-2 gap-y-4">
            {g.items.map((p) => (
              <li key={p.key} className="min-w-0">
                <button
                  type="button"
                  aria-label={t('addNamed', { name: p.label })}
                  onClick={() => {
                    fav.save([...fav.items.map((i) => i.key), p.key]);
                    onClose();
                  }}
                  className="flex w-full flex-col items-center gap-1.5 text-center active:opacity-60"
                >
                  <MenuIconBox icon={p.icon} />
                  <span className="w-full text-xs leading-tight text-balance">{p.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
