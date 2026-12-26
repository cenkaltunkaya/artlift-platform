'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useApprovalInbox } from '@/lib/approval-inbox';
import { useConversationSummary } from '@/lib/conversations';
import { usePendingOps } from '@/lib/pending-ops';
import { usePortalInboxCount } from '@/lib/portal-inbox';
import { useCan, useIsCustomer } from '@/lib/session';
import { buildMenu, type NavItem, type ResolvedItem } from './nav';

export function matches(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

/** Menüde yalnızca en uzun eşleşen bağlantı seçili görünür (/field/faults açıkken /field seçili olmaz). */
export function activeHref(pathname: string, hrefs: string[]) {
  return hrefs.filter((h) => matches(pathname, h)).sort((a, b) => b.length - a.length)[0];
}

const NAV_OPEN_KEY = 'artlift.nav.open';

/** Menüdeki sayı rozetleri (yalnız ilgili izni olana sorulur; sunucu ayrıca denetler). */
function useNavCounts(): Record<NonNullable<NavItem['count']>, number> {
  // İşlenemeyen saha kaydı sayısı Onaylar kutusunun sorgusundan gelir (tek istek; hata avı H10).
  const inbox = useApprovalInbox({ defer: true });
  const portalMessages = usePortalInboxCount();
  const conversations = useConversationSummary();
  // Bekleyen işlemler: sunucudan değil, bu telefondaki kuyruklardan sayılır.
  const pendingOps = usePendingOps().length;
  return { fieldUnprocessed: inbox.counts.unprocessed, approvals: inbox.total, portalMessages, customerMessages: conversations.data?.unread ?? 0, pendingOps };
}

export function CountBadge({ n, label }: { n: number; label: string }) {
  if (!n) return null;
  return (
    <span className="ms-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-xs font-semibold text-white tabular-nums">
      <span aria-hidden>{n > 99 ? '99+' : n}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Menünün içeriği ve açık grubu: yan menü, tablet çekmecesi ve telefonun tam ekran menüsü aynı kuralla çizilir. */
export function useSideNav() {
  const can = useCan();
  const isCustomer = useIsCustomer();
  const pathname = usePathname();
  const menu = buildMenu(can, isCustomer);
  // Seçili madde: adresi (ya da birleşen sayfalarından biri) en uzun eşleşen madde (/field/faults açıkken /field seçili olmaz).
  const current = activeHref(pathname, menu.groups.flatMap((g) => g.items.flatMap((i) => i.hrefs)));
  const isActive = (i: ResolvedItem) => !!current && i.hrefs.includes(current);
  const activeGroup = menu.flat ? undefined : menu.groups.find((g) => g.items.some(isActive))?.key;
  const groupKeys = menu.groups.map((g) => g.key).join(',');
  // Gruplar açılıp kapanır; seçim tarayıcıda hatırlanır. Bulunulan sayfanın grubu her zaman açık gelir.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let saved: Record<string, boolean> = {};
    try {
      saved = JSON.parse(localStorage.getItem(NAV_OPEN_KEY) ?? '{}') as Record<string, boolean>;
    } catch {
      /* bozuk kayıt: varsayılana dön */
    }
    // 18.12 Cenk: bir grup açılınca diğerleri kapanır (akordeon). Aynı anda en çok bir grup açık kalır:
    // bulunulan sayfanın grubu, yoksa hatırlanan açık grup.
    const keys = groupKeys.split(',');
    const keep = activeGroup ?? keys.find((k) => saved[k]);
    setOpen(Object.fromEntries(keys.map((k) => [k, k === keep])));
  }, [activeGroup, groupKeys]);
  const toggle = (key: string) =>
    setOpen((o) => {
      const next = isOpen(o, key) ? { ...o, [key]: false } : Object.fromEntries(menu.groups.map((g) => [g.key, g.key === key]));
      try {
        localStorage.setItem(NAV_OPEN_KEY, JSON.stringify(next));
      } catch {
        /* gizli sekme vb.: yalnızca bu oturumda hatırlanır */
      }
      return next;
    });
  const isOpen = (o: Record<string, boolean>, key: string) => o[key] ?? key === activeGroup;
  const counts = useNavCounts();
  const countOf = (i: ResolvedItem) => (i.item.count ? counts[i.item.count] : 0);
  return { menu, isActive, activeGroup, open, toggle, isOpen, countOf };
}
