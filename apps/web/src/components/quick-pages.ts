'use client';
import { QUICK_PAGE_KEYS, quickPageItemKey, type Permission, type QuickPageKey } from '@artlift/shared';
import { BadgeCheck, FileSignature, Megaphone, Package, ShoppingCart, UserPlus, type LucideIcon } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import { ALL_PAGES, audienceFits, FLAT_HIDDEN, NAV, pageLabelKey } from './nav';

/**
 * Hızlı menüye eklenebilen sayfalar (Cenk 23.12: "programın tamamından bir menüyü buraya ekleyeyim").
 * Kaynak web menüsüdür (nav.ts): her sayfa kendi ikonu ve adıyla, menüdeki izin kuralıyla aynen süzülür.
 * Ek olarak bazı sayfaların "yeni kayıt" eylemleri (Yeni personel, Yeni asansör...) seçilebilir.
 * Kayıtta yalnız anahtar durur (`p:cheques`); adres her zaman buradaki bilinen listeden gelir.
 */
export type QuickPage = {
  /** Hızlı menü madde anahtarı: `p:<sayfa anahtarı>`. */
  itemKey: string;
  key: QuickPageKey;
  href: string;
  icon: LucideIcon;
  label: string;
  /** Seçicideki grup (nav.group.*). */
  group: string;
  /** Birleşik maddenin sekmesiyse üst maddenin adı (ör. "Personel" > "Personel kartları"). */
  parent?: string;
};

type Can = (p: Permission) => boolean;

/** "Yeni kayıt" eylemleri: sayfanın kendi düğmesindeki izinle (liste izni + oluşturma izni). */
const ACTIONS: { key: QuickPageKey; href: string; icon: LucideIcon; group: string; need: Permission[] }[] = [
  { key: 'newUser', href: '/users/new', icon: UserPlus, group: 'staff', need: ['user.read', 'user.create'] },
  { key: 'newElevator', href: '/elevators/new', icon: ElevatorIcon, group: 'customers', need: ['elevator.read', 'elevator.create'] },
  { key: 'newAnnouncement', href: '/announcements/new', icon: Megaphone, group: 'customers', need: ['announcement.manage'] },
  { key: 'newInspection', href: '/inspections/new', icon: BadgeCheck, group: 'field', need: ['inspection.read', 'inspection.manage'] },
  { key: 'newContract', href: '/contracts/new', icon: FileSignature, group: 'admin', need: ['contract.read', 'contract.manage'] },
  { key: 'newMaterial', href: '/stock/materials/new', icon: Package, group: 'stock', need: ['stock.read', 'stock.manage'] },
  { key: 'newPurchaseOrder', href: '/stock/purchase-orders/new', icon: ShoppingCart, group: 'stock', need: ['stock.read', 'stock.manage'] },
];

const KNOWN = new Set<string>(QUICK_PAGE_KEYS);
const GROUP_ORDER = NAV.map((g) => g.key);

/** Kişinin ekleyebileceği tüm sayfa ve eylemler, menüdeki grup sırasıyla (izinsizler yok). */
export function quickPagesFor(can: Can, opts: { isCustomer: boolean; assigned: boolean }, label: (key: string, parent?: string) => { label: string; parent?: string }): QuickPage[] {
  if (opts.isCustomer) return [];
  const out: QuickPage[] = [];
  const seen = new Set<string>();
  for (const p of ALL_PAGES) {
    if (!KNOWN.has(p.key) || seen.has(p.key)) continue;
    if (!audienceFits(p.audience, false)) continue;
    // nav.ts'deki izin kuralı aynen (resolveItem/global-search ile aynı).
    if ((p.permission && !can(p.permission)) || (p.when && !p.when(can))) continue;
    // Teknisyen (ASSIGNED) cari/asansör listesini açamaz (panel-shell ile aynı kural).
    if (opts.assigned && FLAT_HIDDEN.includes(p.href)) continue;
    seen.add(p.key);
    const l = label(p.key, p.parent);
    out.push({ itemKey: quickPageItemKey(p.key as QuickPageKey), key: p.key as QuickPageKey, href: p.href, icon: p.icon, group: p.group, ...l });
  }
  for (const a of ACTIONS) {
    if (!a.need.every((x) => can(x))) continue;
    out.push({ itemKey: quickPageItemKey(a.key), key: a.key, href: a.href, icon: a.icon, group: a.group, ...label(a.key) });
  }
  const rank = (g: string) => GROUP_ORDER.indexOf(g);
  return out.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0].group) - rank(b[0].group) || a[1] - b[1]).map(([x]) => x);
}

const ACTION_KEYS = new Set<string>(ACTIONS.map((a) => a.key));

export function useQuickPages(): QuickPage[] {
  const can = useCan();
  const isCustomer = useIsCustomer();
  const me = useMe();
  const tn = useTranslations('nav');
  const ta = useTranslations('quickMenu.action');
  const assigned = me.dataScope === 'ASSIGNED';
  return useMemo(
    () =>
      quickPagesFor(can, { isCustomer, assigned }, (key, parent) => ({
        label: ACTION_KEYS.has(key) ? ta(key as 'newUser') : tn(pageLabelKey(key) as 'dashboard'),
        parent: parent ? tn(parent as 'dashboard') : undefined,
      })),
    [can, isCustomer, assigned, tn, ta],
  );
}
