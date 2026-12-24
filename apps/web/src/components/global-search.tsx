'use client';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Building, Building2, CalendarOff, Clock, Contact, CornerDownLeft, FileSignature, FileText, HardHat, Package, ReceiptText, Search, TriangleAlert, UserRound, Users, Wrench, type LucideIcon } from 'lucide-react';
import { ElevatorIcon, FaultIcon } from '@/components/icons';
import { Dialog as D } from 'radix-ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatPhone } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import type { QuoteListItem } from '@/lib/quotes';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import type { Customer, Elevator, Page } from '@/lib/types';
import { ALL_PAGES, audienceFits, pageLabelKey } from './nav';
import { useQuickCreate } from './quick-create';

type Hit = { id: string; href: string; icon: LucideIcon; title: string; meta?: string };
type Group = { key: string; hits: Hit[] };

const LIMIT = 5;

/** Sunucudaki tek arama ucu (Ar-Ge tur 7): her tür kişinin izni ve veri kapsamıyla; izni olmayan tür boş gelir. */
type SearchResult = {
  workOrders: { id: string; number: string; title: string; type: string; status: string; building: string; customer: string; field: boolean }[];
  contracts: { id: string; number: string; status: string; customer: string }[];
  buildings: { id: string; name: string; district: string | null; city: string | null; customer: string; managerName?: string | null; managerPhone?: string | null }[];
  staff: { id: string; name: string; phone: string }[];
  materials: { id: string; code: string; name: string }[];
  /** 24.12.2026 (ekran-masaustu-saha-06): telefonla ve belge numarasıyla bulunanlar. */
  contacts?: { id: string; name: string; phone: string | null }[];
  portalUsers?: { id: string; name: string; phone: string; status?: string }[];
  maintenance?: { id: string; number: string; period: string; elevator: string; building: string }[];
  payments?: { id: string; number: string; customer: string }[];
  inspections?: { id: string; number: string; elevator: string; building: string }[];
  leaves?: { id: string; number: string; name: string }[];
};
/** "/search" ucunu kullanabilen izinler (biri yetiyor). */
const SEARCH_PERMS = ['workorder.read', 'workorder.manage', 'workorder.perform', 'contract.read', 'building.read', 'staff.read', 'stock.read', 'contact.read', 'portal.manage', 'maintenance.read', 'payment.read', 'inspection.manage', 'leave.read'] as const;

/** Son açılan kayıtlar (bu tarayıcıda, kişiye göre). İkon türden çözülür; yalnız adres ve metin saklanır. */
const RECENT_MAX = 8;
type Recent = { id: string; href: string; kind: string; title: string; meta?: string };
const KIND_ICON: Record<string, LucideIcon> = {
  customers: Building,
  elevators: ElevatorIcon,
  faults: FaultIcon,
  quotes: FileText,
  workOrders: HardHat,
  contracts: FileSignature,
  buildings: Building2,
  staff: UserRound,
  materials: Package,
  contacts: Contact,
  portalUsers: Users,
  maintenance: Wrench,
  payments: ReceiptText,
  inspections: BadgeCheck,
  leaves: CalendarOff,
};
const recentKey = (userId: string) => `artlift.search.recent.${userId}`;
function readRecent(userId: string): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(userId)) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Recent[]).filter((r) => r && typeof r.href === 'string' && r.href.startsWith('/') && !r.href.startsWith('//')).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function pushRecent(userId: string, r: Recent) {
  try {
    const next = [r, ...readRecent(userId).filter((x) => x.href !== r.href)].slice(0, RECENT_MAX);
    localStorage.setItem(recentKey(userId), JSON.stringify(next));
  } catch {
    /* gizli sekme / dolu depo: hatırlanmaz */
  }
}

/** Türkçe büyük/küçük harf ve aksan farkı gözetmeden karşılaştırma. */
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{Diacritic}/gu, '');

/**
 * Üst çubuktaki genel arama (Ctrl+K / ⌘K): cari, asansör, arıza, teklif ve menü sayfaları tek kutudan.
 * Her kaynak yalnızca kullanıcının okuma izni varsa sorgulanır; sunucu yetkiyi ayrıca denetler.
 */
export function GlobalSearch() {
  const t = useTranslations('search');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex size-11 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink md:h-11 md:w-72 lg:h-9 md:justify-start md:gap-2.5 md:border md:border-line md:bg-canvas/60 md:px-3 md:text-sm md:hover:border-ink/15 lg:w-80"
      >
        <Search className="size-4.5 shrink-0 md:size-4" aria-hidden />
        {/* Telefonda yalnız simge görünür: adı buradan okunur. Geniş ekranda okunan ad görünen yazının kendisidir (hiz-erisilebilirlik-14). */}
        <span className="sr-only md:hidden">{t('open')}</span>
        <span className="hidden min-w-0 flex-1 truncate text-start whitespace-nowrap md:block">{t('button')}</span>
        {/* Klavyesiz (dokunmatik) cihazda kısayol etiketi gösterilmez (ekran-tablet-19). */}
        <kbd className="hidden rounded border border-line bg-surface px-1.5 font-sans text-xs text-muted md:pointer-fine:block">Ctrl K</kbd>
      </button>
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="dialog-overlay fixed inset-0 z-50 bg-night/55 backdrop-blur-sm" />
          <D.Content
            aria-describedby={undefined}
            className="dialog-content fixed inset-x-0 top-0 z-50 flex max-h-[100dvh] flex-col bg-surface shadow-lg ring-1 ring-black/5 sm:inset-x-auto sm:start-1/2 sm:top-[12vh] sm:max-h-[70vh] sm:w-[calc(100%-2rem)] sm:max-w-xl sm:rounded-2xl sm:-translate-x-1/2"
          >
            <D.Title className="sr-only">{t('title')}</D.Title>
            {open && <Palette onClose={() => setOpen(false)} />}
          </D.Content>
        </D.Portal>
      </D.Root>
    </>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const fmt = useFormatter();
  const t = useTranslations('search');
  const tn = useTranslations('nav');
  const tc = useTranslations('common');
  const tqc = useTranslations('quickCreate');
  const tAll = useTranslations();
  const me = useMe();
  const userId = me.user.id;
  const [recent, setRecent] = useState<Recent[]>([]);
  useEffect(() => setRecent(readRecent(userId)), [userId]);
  const quick = useQuickCreate();
  const can = useCan();
  const isCustomer = useIsCustomer();
  const router = useRouter();
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const q = useDeferredValue(text.trim());
  const ready = q.length >= 2;
  const enc = encodeURIComponent(q);
  const opts = { enabled: ready && !isCustomer, staleTime: 30_000 };

  const customers = useQuery({
    queryKey: ['search', 'customers', q],
    queryFn: () => api<Page<Customer>>(`/customers?customerStatus=all&limit=${LIMIT}&q=${enc}`),
    ...opts,
    enabled: opts.enabled && can('customer.read'),
  });
  const elevators = useQuery({
    queryKey: ['search', 'elevators', q],
    queryFn: () => api<Page<Elevator>>(`/elevators?limit=${LIMIT}&q=${enc}`),
    ...opts,
    enabled: opts.enabled && can('elevator.read'),
  });
  const faults = useQuery({
    queryKey: ['search', 'faults', q],
    queryFn: () => api<Page<FaultRow>>(`/faults?tab=all&limit=${LIMIT}&q=${enc}`),
    ...opts,
    enabled: opts.enabled && can('fault.read'),
  });
  const quotes = useQuery({
    queryKey: ['search', 'quotes', q],
    queryFn: () => api<Page<QuoteListItem>>(`/quotes?limit=${LIMIT}&q=${enc}`),
    ...opts,
    enabled: opts.enabled && can('quote.read'),
  });

  const more = useQuery({
    queryKey: ['search', 'more', q],
    queryFn: () => api<SearchResult>(`/search?limit=${LIMIT}&q=${enc}`),
    ...opts,
    enabled: opts.enabled && SEARCH_PERMS.some((p) => can(p)),
  });
  const status = (key: string) => (tAll.has(key) ? tAll(key) : undefined);

  // Sayfalar: izinli olanlar arasında adı (ya da eski adı) eşleşenler. Menüde durmayan sayfalar da bulunur
  // (Ayarlar içindekiler, Onaylar'a taşınanlar, saha listeleri); yazmadan önce boş kalır.
  const pages = useMemo<Hit[]>(() => {
    if (!q) return [];
    const needle = fold(q);
    const seen = new Set<string>();
    return ALL_PAGES.filter((i) => audienceFits(i.audience, isCustomer) && (!i.permission || can(i.permission)) && (!i.when || i.when(can)))
      .filter((i) => [tn(pageLabelKey(i.key)), ...(i.alias ?? []).map((a) => tn(`alias.${a}`))].some((n) => fold(n).includes(needle)))
      .filter((i) => !seen.has(i.href) && !!seen.add(i.href))
      .map((i) => ({ id: i.href, href: i.href, icon: i.icon, title: tn(pageLabelKey(i.key)), meta: i.parent ? tn(i.parent) : tn(`group.${i.group}`) }))
      .slice(0, LIMIT);
  }, [q, can, isCustomer, tn]);

  // Komutlar: "arıza aç", "bakım teklifi", "tahsilat" yazınca hızlı oluştur seçenekleri en üstte çıkar (Elif, ofis).
  const actions = useMemo<Hit[]>(() => {
    if (!q || !quick) return [];
    const needle = fold(q);
    return [
      // Kapatılan maddeler de aranır (yalnız Hızlı oluştur menüsünde gizlenir); sıra kişinin menü sırası.
      ...[...quick.sections.flatMap((s) => s.items).filter((a) => !a.page), ...quick.all].filter((a, i, arr) => arr.findIndex((x) => x.key === a.key) === i).map((a) => (a.key.startsWith('quote-') ? { ...a, label: tqc('quoteTitle', { type: a.label }) } : a)),
    ]
      .filter((a) => fold(a.label).includes(needle) || fold(a.hint ?? '').includes(needle))
      .map((a) => ({ id: a.key, href: a.href, icon: a.icon, title: a.label, meta: a.hint }))
      .slice(0, LIMIT);
  }, [q, quick, tqc]);

  const groups: Group[] = [
    { key: 'actions', hits: actions },
    { key: 'pages', hits: pages },
    {
      key: 'customers',
      hits: (ready ? (customers.data?.items ?? []) : []).map((c) => ({
        id: c.id,
        href: `/customers/${c.id}`,
        icon: Building,
        title: c.name,
        meta: [c.code, c.district, c.city].filter(Boolean).join(' · '),
      })),
    },
    {
      key: 'elevators',
      hits: (ready ? (elevators.data?.items ?? []) : []).map((e) => ({
        id: e.id,
        href: `/elevators/${e.id}`,
        icon: ElevatorIcon,
        title: `${e.building.name} – ${e.name}`,
        meta: [e.code, e.building.customer.name].join(' · '),
      })),
    },
    {
      key: 'faults',
      hits: (ready ? (faults.data?.items ?? []) : []).map((f) => ({
        id: f.id,
        href: `/faults/${f.id}`,
        icon: TriangleAlert,
        title: `${f.elevator.building.name} – ${f.elevator.name}`,
        meta: `${f.number} · ${f.description}`,
      })),
    },
    {
      key: 'quotes',
      hits: (ready ? (quotes.data?.items ?? []) : []).map((x) => ({
        id: x.id,
        href: `/quotes/${x.id}`,
        icon: FileText,
        title: x.customer.name,
        meta: [x.displayNumber, x.title].filter(Boolean).join(' · '),
      })),
    },
    {
      key: 'workOrders',
      hits: (ready ? (more.data?.workOrders ?? []) : []).map((w) => ({
        id: w.id,
        href: w.field ? `/field/work-orders/${w.id}` : `/work-orders/${w.id}`,
        icon: HardHat,
        title: [w.building, w.title].filter(Boolean).join(' – '),
        meta: [w.number, status(`workOrders.status.${w.status}`), w.customer].filter(Boolean).join(' · '),
      })),
    },
    {
      key: 'contracts',
      hits: (ready ? (more.data?.contracts ?? []) : []).map((c) => ({
        id: c.id,
        href: `/contracts/${c.id}`,
        icon: FileSignature,
        title: c.customer,
        meta: [c.number, status(`contracts.status.${c.status}`)].filter(Boolean).join(' · '),
      })),
    },
    {
      key: 'buildings',
      hits: (ready ? (more.data?.buildings ?? []) : []).map((b) => ({
        id: b.id,
        href: `/buildings/${b.id}`,
        icon: Building2,
        title: b.name,
        meta: [b.customer, b.managerName ? t('managerOf', { name: b.managerName }) : '', b.managerPhone ? formatPhone(b.managerPhone) : '', b.district, b.city].filter(Boolean).join(' · '),
      })),
    },
    {
      key: 'staff',
      hits: (ready ? (more.data?.staff ?? []) : []).map((u) => ({ id: u.id, href: `/staff/${u.id}`, icon: UserRound, title: u.name, meta: u.phone })),
    },
    {
      key: 'materials',
      hits: (ready ? (more.data?.materials ?? []) : []).map((m) => ({ id: m.id, href: `/stock/materials/${m.id}`, icon: Package, title: m.name, meta: m.code })),
    },
    {
      key: 'contacts',
      hits: (ready ? (more.data?.contacts ?? []) : []).map((c) => ({ id: c.id, href: `/contacts/${c.id}`, icon: Contact, title: c.name, meta: c.phone ? formatPhone(c.phone) : undefined })),
    },
    {
      key: 'portalUsers',
      hits: (ready ? (more.data?.portalUsers ?? []) : []).map((u) => ({ id: u.id, href: `/portal-users?tab=${u.status === 'PENDING' ? 'PENDING' : u.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'}&q=${encodeURIComponent(u.phone)}`, icon: Users, title: u.name, meta: formatPhone(u.phone) })),
    },
    {
      key: 'maintenance',
      hits: (ready ? (more.data?.maintenance ?? []) : []).map((m) => ({ id: m.id, href: `/maintenance/${m.id}`, icon: Wrench, title: `${m.building} – ${m.elevator}`, meta: [m.number, m.period ? fmt.dateTime(new Date(m.period), { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''].filter(Boolean).join(' · ') })),
    },
    {
      key: 'payments',
      hits: (ready ? (more.data?.payments ?? []) : []).map((p) => ({ id: p.id, href: `/account/payments/${p.id}`, icon: ReceiptText, title: p.customer, meta: p.number })),
    },
    {
      key: 'inspections',
      hits: (ready ? (more.data?.inspections ?? []) : []).map((i) => ({ id: i.id, href: `/inspections/${i.id}`, icon: BadgeCheck, title: `${i.building} – ${i.elevator}`, meta: i.number })),
    },
    {
      key: 'leaves',
      hits: (ready ? (more.data?.leaves ?? []) : []).map((l) => ({ id: l.id, href: `/leave/${l.id}`, icon: CalendarOff, title: l.name, meta: l.number })),
    },
  ].filter((g) => g.hits.length);

  // Kutu boşken "Son açtıklarım" (bu tarayıcıda, son 8 kayıt).
  const recentGroup: Group | null = !q && recent.length ? { key: 'recent', hits: recent.map((r) => ({ id: r.href, href: r.href, icon: KIND_ICON[r.kind] ?? Clock, title: r.title, meta: r.meta })) } : null;
  const shown = recentGroup ? [recentGroup] : groups;
  const kindOf = new Map([
    ...groups.flatMap((g) => g.hits.map((h) => [h, g.key] as const)),
    ...(recentGroup?.hits.map((h, i) => [h, recent[i]!.kind] as const) ?? []),
  ]);
  const flat = shown.flatMap((g) => g.hits);
  const loading = ready && [customers, elevators, faults, quotes, more].some((r) => r.isFetching);
  const active = Math.min(cursor, Math.max(flat.length - 1, 0));

  useEffect(() => setCursor(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    // Yalnız kayıtlar hatırlanır (sayfa ve hızlı oluştur sonuçları değil); son açılan en üstte.
    const kind = kindOf.get(h);
    if (kind && KIND_ICON[kind]) pushRecent(userId, { id: h.id, href: h.href, kind, title: h.title, meta: h.meta });
    onClose();
    router.push(h.href);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(flat[active]);
    }
  };

  let index = -1;
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 sm:px-5">
        <Search className="size-5 shrink-0 text-muted" aria-hidden />
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('placeholder')}
          aria-label={t('title')}
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls="global-search-list"
          aria-activedescendant={flat.length ? `gs-${active}` : undefined}
          className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
        />
        {loading && <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand" />}
        <D.Close className="shrink-0 rounded-md px-2 py-1 text-[0.8125rem] text-muted hover:bg-canvas hover:text-ink">{tc('close')}</D.Close>
      </div>
      <div ref={listRef} id="global-search-list" role="listbox" aria-label={t('results')} className="min-h-0 flex-1 overflow-y-auto p-2">
        {!q && !recentGroup && <p className="px-3 py-8 text-center text-sm text-muted">{t('hint')}</p>}
        {q && !ready && !pages.length && !actions.length && <p className="px-3 py-8 text-center text-sm text-muted">{t('minLength')}</p>}
        {ready && !loading && !flat.length && <p className="px-3 py-8 text-center text-sm text-muted">{t('empty', { query: q })}</p>}
        {shown.map((g) => (
          <div key={g.key} role="group" aria-label={t(`group.${g.key}`)} className="pb-1">
            <p className="px-3 pt-2.5 pb-1 text-xs font-semibold tracking-wider text-muted uppercase">{t(`group.${g.key}`)}</p>
            {g.hits.map((h) => {
              index += 1;
              const i = index;
              const on = i === active;
              return (
                <div
                  key={`${g.key}-${h.id}`}
                  id={`gs-${i}`}
                  role="option"
                  aria-selected={on}
                  data-active={on}
                  onMouseMove={() => setCursor(i)}
                  onClick={() => go(h)}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2', on ? 'bg-brand-soft' : 'hover:bg-canvas')}
                >
                  <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', on ? 'bg-brand text-on-brand' : 'bg-canvas text-muted')}>
                    <h.icon />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{h.title}</span>
                    {h.meta && <span className="block truncate text-[0.8125rem] text-muted">{h.meta}</span>}
                  </span>
                  {on && <CornerDownLeft aria-hidden className="hidden size-4 shrink-0 text-brand sm:block" />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="hidden shrink-0 items-center gap-4 border-t border-line bg-canvas/60 px-5 py-2.5 text-xs text-muted sm:flex sm:rounded-b-2xl">
        <span>
          <kbd className="font-sans">↑ ↓</kbd> {t('keys.move')}
        </span>
        <span>
          <kbd className="font-sans">Enter</kbd> {t('keys.open')}
        </span>
        <span>
          <kbd className="font-sans">Esc</kbd> {t('keys.close')}
        </span>
      </div>
    </>
  );
}
