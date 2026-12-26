'use client';
import { searchKey } from '@artlift/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Archive, BadgeCheck, Building, Building2, CalendarClock, CalendarOff, Contact, FileBadge, FileSignature, FileText, HandCoins, Handshake, HardHat, ListTodo, Megaphone, MessageCircle, Package, PackageSearch,
  PhoneCall, ReceiptText, ScrollText, ShoppingCart, Truck, UserRound, Users, Wallet, Wrench, type LucideIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { ElevatorIcon, FaultIcon } from '@/components/icons';
import { api } from '@/lib/api';
import type { FaultRow } from '@/lib/faults';
import { formatPhone } from '@/lib/format';
import type { QuoteListItem } from '@/lib/quotes';
import { useCan, useIsCustomer, useMe } from '@/lib/session';
import type { Customer, Elevator, Page } from '@/lib/types';
import { ALL_PAGES, audienceFits, pageLabelKey } from '../nav';
import { useQuickCreate } from '../quick-create';
import { CATEGORY_KEYS, hitScore, splitCategory, type CategoryKey } from './categories';

export type Hit = { id: string; href: string; icon: LucideIcon; title: string; meta?: string };
export type Group = { key: string; hits: Hit[]; /** "Tümü" bağlantısı: aynı aramayla açılan liste sayfası. */ all?: string };

const LIMIT = 5;
/** Tür adı yazıldıysa yalnız o tür gösterilir; daha uzun liste sığar. */
const LIMIT_ONE = 8;
const DEBOUNCE = 180;

/** Sunucudaki tek arama ucu: her tür kişinin izni ve veri kapsamıyla; izni olmayan tür boş gelir. */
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
  /** 26.12.2026 (Cenk): programdaki diğer bütün kayıtlar ve arşiv. */
  tasks?: { id: string; title: string; status: string; dueAt: string | null; place: string | null; assignee: string }[];
  calls?: { id: string; topic: string; note: string; who: string | null; place: string | null; createdAt: string }[];
  conversations?: { id: string; number: string; subject: string; status: string; place: string }[];
  partners?: { id: string; name: string; kind: string; phone: string | null }[];
  purchaseOrders?: { id: string; number: string; supplier: string }[];
  partRequests?: { id: string; status: string; fault: string; building: string; elevator: string; parts: string }[];
  assets?: { id: string; code: string; name: string; plate: string | null }[];
  expenses?: { id: string; number: string; note: string; spentOn: string | null; user: string }[];
  advances?: { id: string; number: string; reason: string; user: string }[];
  announcements?: { id: string; title: string; createdAt: string }[];
  documents?: { id: string; name: string; docNo: string; validUntil: string | null }[];
  cheques?: { id: string; paymentId: string; chequeNo: string; bank: string; dueOn: string | null; customer: string }[];
  depots?: { id: string; name: string; plate: string | null }[];
  appointments?: { id: string; plannedOn: string | null; timeWindow: string; bodyName: string; building: string; elevator: string }[];
  archived?: { kind: ArchiveKind; id: string; title: string; meta: string | null }[];
};
type ArchiveKind = 'customers' | 'buildings' | 'elevators' | 'materials' | 'partners' | 'contacts' | 'staff';

/** "/search" ucunu kullanabilen izinler (biri yetiyor). */
const SEARCH_PERMS = [
  'workorder.read', 'workorder.manage', 'workorder.perform', 'contract.read', 'building.read', 'staff.read', 'stock.read', 'contact.read', 'portal.manage', 'maintenance.read', 'payment.read', 'inspection.manage', 'leave.read',
  'task.read', 'call.read', 'conversation.reply', 'quote.create', 'asset.read', 'expense.approve', 'expense.submit', 'advance.manage', 'advance.request', 'announcement.manage', 'settings.read',
] as const;

export const KIND_ICON: Record<string, LucideIcon> = {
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
  tasks: ListTodo,
  calls: PhoneCall,
  conversations: MessageCircle,
  partners: Handshake,
  purchaseOrders: ShoppingCart,
  partRequests: PackageSearch,
  assets: Wallet,
  expenses: ScrollText,
  advances: HandCoins,
  announcements: Megaphone,
  documents: FileBadge,
  cheques: ReceiptText,
  depots: Truck,
  appointments: CalendarClock,
  archived: Archive,
};

const RECORD_HREF: Record<ArchiveKind, string> = {
  customers: '/customers',
  buildings: '/buildings',
  elevators: '/elevators',
  materials: '/stock/materials',
  partners: '/stock/suppliers',
  contacts: '/contacts',
  staff: '/staff',
};

/** Liste sayfaları aramayı adresten okur; sonuç sınıra dayandıysa "Tümü" buraya götürür. */
const LIST_HREF: Partial<Record<CategoryKey, (q: string) => string>> = {
  customers: (q) => `/customers?q=${q}`,
  elevators: (q) => `/elevators?q=${q}`,
  faults: (q) => `/faults?tab=all&q=${q}`,
  quotes: (q) => `/quotes?q=${q}`,
  contracts: (q) => `/contracts?q=${q}`,
  staff: (q) => `/staff?q=${q}`,
  materials: (q) => `/stock/materials?q=${q}`,
  contacts: (q) => `/contacts?q=${q}`,
  calls: (q) => `/calls?q=${q}`,
  conversations: (q) => `/customer-messages?q=${q}`,
  partners: (q) => `/stock/suppliers?q=${q}`,
  assets: (q) => `/staff/assets?q=${q}`,
};

function useDebounced(value: string) {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (!value) return setV('');
    const id = setTimeout(() => setV(value), DEBOUNCE);
    return () => clearTimeout(id);
  }, [value]);
  return v;
}

/** Bir yazı (ve varsa tek tür) için kayıt sonuçları. `on` kapalıyken hiçbir istek atılmaz. */
function useRecords(q: string, kind: CategoryKey | null, on: boolean) {
  const fmt = useFormatter();
  const t = useTranslations('search');
  const tAll = useTranslations();
  const can = useCan();
  const me = useMe();
  const isCustomer = useIsCustomer();
  const limit = kind ? LIMIT_ONE : LIMIT;
  const active = on && !isCustomer && (kind !== null || q.length >= 2);
  const enc = encodeURIComponent(q);
  const wants = (k: CategoryKey) => kind === null || kind === k;
  const base = { staleTime: 30_000, placeholderData: keepPreviousData };
  // Teknisyen cari ve asansör listesine göz atamaz; sunucu en az 2 harf ister.
  const browse = q.length >= 2 || me.dataScope !== 'ASSIGNED';
  const url = (path: string) => `${path}${path.includes('?') ? '&' : '?'}limit=${limit}${q ? `&q=${enc}` : ''}`;

  const customers = useQuery({
    queryKey: ['search', 'customers', q, limit],
    queryFn: () => api<Page<Customer>>(url('/customers?customerStatus=all')),
    ...base,
    enabled: active && wants('customers') && browse && can('customer.read'),
  });
  const elevators = useQuery({
    queryKey: ['search', 'elevators', q, limit],
    queryFn: () => api<Page<Elevator>>(url('/elevators')),
    ...base,
    enabled: active && wants('elevators') && browse && can('elevator.read'),
  });
  const faults = useQuery({
    queryKey: ['search', 'faults', q, limit],
    queryFn: () => api<Page<FaultRow>>(url('/faults?tab=all')),
    ...base,
    enabled: active && wants('faults') && can('fault.read'),
  });
  const quotes = useQuery({
    queryKey: ['search', 'quotes', q, limit],
    queryFn: () => api<Page<QuoteListItem>>(url('/quotes')),
    ...base,
    enabled: active && wants('quotes') && can('quote.read'),
  });
  const own = kind !== null && ['customers', 'elevators', 'faults', 'quotes'].includes(kind);
  const more = useQuery({
    queryKey: ['search', 'more', q, kind],
    queryFn: () => api<SearchResult>(`${url('/search')}${kind ? `&kind=${kind}` : ''}`),
    ...base,
    enabled: active && !own && SEARCH_PERMS.some((p) => can(p)),
  });

  const status = (key: string) => (tAll.has(key) ? tAll(key) : undefined);
  const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');
  const day = (v: string | null | undefined) => (v ? fmt.dateTime(new Date(v), { day: 'numeric', month: 'long', year: 'numeric', timeZone: v.length === 10 ? 'UTC' : 'Europe/Istanbul' }) : '');
  const m = active && !own ? more.data : undefined;
  const from = <T, >(rows: T[] | undefined, map: (r: T) => Omit<Hit, 'icon'>, key: string): Group => ({ key, hits: (rows ?? []).map((r) => ({ icon: KIND_ICON[key]!, ...map(r) })) });

  const groups: Group[] = !active
    ? []
    : [
        from(wants('customers') && browse ? customers.data?.items : [], (c) => ({ id: c.id, href: `/customers/${c.id}`, title: c.name, meta: join(c.code, c.district, c.city) }), 'customers'),
        from(m?.buildings, (b) => ({ id: b.id, href: `/buildings/${b.id}`, title: b.name, meta: join(b.customer, b.managerName && t('managerOf', { name: b.managerName }), b.managerPhone && formatPhone(b.managerPhone), b.district, b.city) }), 'buildings'),
        from(wants('elevators') && browse ? elevators.data?.items : [], (e) => ({ id: e.id, href: `/elevators/${e.id}`, title: `${e.building.name} – ${e.name}`, meta: join(e.code, e.building.customer.name) }), 'elevators'),
        from(wants('faults') ? faults.data?.items : [], (f) => ({ id: f.id, href: `/faults/${f.id}`, title: `${f.elevator.building.name} – ${f.elevator.name}`, meta: join(f.number, status(`faults.status.${f.status}`), f.description) }), 'faults'),
        from(m?.maintenance, (x) => ({ id: x.id, href: `/maintenance/${x.id}`, title: `${x.building} – ${x.elevator}`, meta: join(x.number, x.period && fmt.dateTime(new Date(x.period), { month: 'long', year: 'numeric', timeZone: 'UTC' })) }), 'maintenance'),
        from(wants('quotes') ? quotes.data?.items : [], (x) => ({ id: x.id, href: `/quotes/${x.id}`, title: x.customer.name, meta: join(x.displayNumber, status(`quotes.status.${x.status}`), x.title) }), 'quotes'),
        from(m?.contracts, (c) => ({ id: c.id, href: `/contracts/${c.id}`, title: c.customer, meta: join(c.number, status(`contracts.status.${c.status}`)) }), 'contracts'),
        from(m?.workOrders, (w) => ({ id: w.id, href: w.field ? `/field/work-orders/${w.id}` : `/work-orders/${w.id}`, title: [w.building, w.title].filter(Boolean).join(' – '), meta: join(w.number, status(`workOrders.status.${w.status}`), w.customer) }), 'workOrders'),
        from(m?.tasks, (x) => ({ id: x.id, href: `/tasks?task=${x.id}`, title: x.title, meta: join(status(`tasks.status.${x.status}`), day(x.dueAt), x.place, x.assignee) }), 'tasks'),
        from(m?.calls, (x) => ({ id: x.id, href: `/calls?q=${encodeURIComponent(searchKey(x.note).split(' ').slice(0, 4).join(' '))}`, title: x.note, meta: join(status(`calls.topic.${x.topic}`), x.who, x.place, day(x.createdAt)) }), 'calls'),
        from(m?.conversations, (x) => ({ id: x.id, href: `/customer-messages/${x.id}`, title: x.subject, meta: join(x.number, status(`conversations.status.${x.status}`), x.place) }), 'conversations'),
        from(m?.partRequests, (x) => ({ id: x.id, href: `/part-requests/${x.id}`, title: x.parts || `${x.building} – ${x.elevator}`, meta: join(x.fault, status(`partRequests.status.${x.status}`), x.parts && `${x.building} – ${x.elevator}`) }), 'partRequests'),
        from(m?.appointments, (x) => ({ id: x.id, href: `/inspections/appointments/${x.id}`, title: `${x.building} – ${x.elevator}`, meta: join(day(x.plannedOn), x.timeWindow, x.bodyName) }), 'appointments'),
        from(m?.inspections, (i) => ({ id: i.id, href: `/inspections/${i.id}`, title: `${i.building} – ${i.elevator}`, meta: i.number }), 'inspections'),
        from(m?.contacts, (c) => ({ id: c.id, href: `/contacts/${c.id}`, title: c.name, meta: c.phone ? formatPhone(c.phone) : undefined }), 'contacts'),
        from(m?.staff, (u) => ({ id: u.id, href: `/staff/${u.id}`, title: u.name, meta: u.phone }), 'staff'),
        from(m?.portalUsers, (u) => ({ id: u.id, href: `/portal-users?tab=${u.status === 'PENDING' ? 'PENDING' : u.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'}&q=${encodeURIComponent(u.phone)}`, title: u.name, meta: formatPhone(u.phone) }), 'portalUsers'),
        from(m?.partners, (x) => ({ id: x.id, href: `/stock/suppliers/${x.id}`, title: x.name, meta: x.phone ? formatPhone(x.phone) : undefined }), 'partners'),
        from(m?.materials, (x) => ({ id: x.id, href: `/stock/materials/${x.id}`, title: x.name, meta: x.code }), 'materials'),
        from(m?.purchaseOrders, (x) => ({ id: x.id, href: `/stock/purchase-orders/${x.id}`, title: x.supplier, meta: x.number }), 'purchaseOrders'),
        from(m?.depots, (x) => ({ id: x.id, href: `/stock/depots/${x.id}`, title: x.name, meta: x.plate ?? undefined }), 'depots'),
        from(m?.assets, (x) => ({ id: x.id, href: `/staff/assets/${x.id}`, title: x.name, meta: join(x.code, x.plate) }), 'assets'),
        from(m?.payments, (p) => ({ id: p.id, href: `/account/payments/${p.id}`, title: p.customer, meta: p.number }), 'payments'),
        from(m?.cheques, (x) => ({ id: x.id, href: `/account/payments/${x.paymentId}`, title: x.customer, meta: join(x.chequeNo, x.bank, day(x.dueOn)) }), 'cheques'),
        from(m?.expenses, (x) => ({ id: x.id, href: `/expenses/${x.id}`, title: x.note || x.user, meta: join(x.number, x.note && x.user, day(x.spentOn)) }), 'expenses'),
        from(m?.advances, (x) => ({ id: x.id, href: `/advances/${x.id}`, title: x.user, meta: join(x.number, x.reason) }), 'advances'),
        from(m?.leaves, (l) => ({ id: l.id, href: `/leave/${l.id}`, title: l.name, meta: l.number }), 'leaves'),
        from(m?.announcements, (x) => ({ id: x.id, href: `/announcements/${x.id}`, title: x.title, meta: day(x.createdAt) }), 'announcements'),
        from(m?.documents, (x) => ({ id: x.id, href: '/settings#company-documents', title: x.name, meta: join(x.docNo, x.validUntil && t('validUntil', { date: day(x.validUntil) })) }), 'documents'),
        from(m?.archived, (x) => ({ id: `${x.kind}-${x.id}`, href: `${RECORD_HREF[x.kind]}/${x.id}`, icon: KIND_ICON[x.kind]!, title: x.title, meta: join(t(`group.${x.kind}`), x.meta) }), 'archived'),
      ].filter((g) => g.hits.length);
  for (const g of groups) if (g.hits.length >= limit) g.all = LIST_HREF[g.key as CategoryKey]?.(enc);
  const queries = [customers, elevators, faults, quotes, more];
  return { groups, loading: active && queries.some((r) => r.isFetching), failed: active && queries.some((r) => r.isError) };
}

/**
 * Genel arama (telefon menüsü, üst çubuktaki büyüteç ve Ctrl+K aynı sonuçları gösterir): menü sayfaları, hızlı oluştur
 * komutları ve programdaki bütün kayıtlar, kategorilere ayrılmış. Tür adı yazılırsa ("arıza", "arıza çınar") yalnız o
 * tür; hiç yoksa yazının tamamı her yerde aranır. Yetkiyi sunucu denetler.
 */
export function useSearch(text: string) {
  const t = useTranslations('search');
  const tn = useTranslations('nav');
  const tqc = useTranslations('quickCreate');
  const can = useCan();
  const isCustomer = useIsCustomer();
  const quick = useQuickCreate();
  const trimmed = text.trim();
  const q = useDebounced(trimmed);

  const words = useMemo(() => Object.fromEntries(CATEGORY_KEYS.map((k) => [k, t(`words.${k}`)])) as Record<CategoryKey, string>, [t]);
  const scoped = useMemo(() => splitCategory(q, words), [q, words]);
  const one = useRecords(scoped?.rest ?? '', scoped?.key ?? null, !!scoped);
  // Tür adıyla hiçbir şey çıkmadıysa ("Teklif Apartmanı" gibi) yazının tamamı aranır.
  const wide = !scoped || (!one.loading && !one.groups.length);
  const all = useRecords(q, null, wide && !!q);
  const records = scoped && one.groups.length ? one : all;
  const loading = trimmed !== q || (!!scoped && one.loading) || (wide && all.loading);

  // Sayfalar: izinli olanlar arasında adı (ya da eski adı) eşleşenler. Menüde durmayan sayfalar da bulunur
  // (Ayarlar içindekiler, Onaylar'a taşınanlar, saha listeleri); yazmadan önce boş kalır.
  const pages = useMemo<Hit[]>(() => {
    if (!q) return [];
    const needle = searchKey(q);
    const seen = new Set<string>();
    return ALL_PAGES.filter((i) => audienceFits(i.audience, isCustomer) && (!i.permission || can(i.permission)) && (!i.when || i.when(can)))
      .filter((i) => [tn(pageLabelKey(i.key)), ...(i.alias ?? []).map((a) => tn(`alias.${a}`))].some((n) => searchKey(n).includes(needle)))
      .filter((i) => !seen.has(i.href) && !!seen.add(i.href))
      .map((i) => ({ id: i.href, href: i.href, icon: i.icon, title: tn(pageLabelKey(i.key)), meta: i.parent ? tn(i.parent) : tn(`group.${i.group}`) }))
      .slice(0, LIMIT);
  }, [q, can, isCustomer, tn]);

  // Komutlar: "arıza aç", "bakım teklifi", "tahsilat" yazınca hızlı oluştur seçenekleri çıkar (Elif, ofis).
  const actions = useMemo<Hit[]>(() => {
    if (!q || !quick) return [];
    const needle = searchKey(q);
    return [
      // Kapatılan maddeler de aranır (yalnız Hızlı oluştur menüsünde gizlenir); sıra kişinin menü sırası.
      ...[...quick.sections.flatMap((s) => s.items).filter((a) => !a.page), ...quick.all].filter((a, i, arr) => arr.findIndex((x) => x.key === a.key) === i).map((a) => (a.key.startsWith('quote-') ? { ...a, label: tqc('quoteTitle', { type: a.label }) } : a)),
    ]
      .filter((a) => searchKey(a.label).includes(needle) || searchKey(a.hint ?? '').includes(needle))
      .map((a) => ({ id: a.key, href: a.href, icon: a.icon, title: a.label, meta: a.hint }))
      .slice(0, LIMIT);
  }, [q, quick, tqc]);

  // Komut ve sayfa adı önce; kayıtlar en yakın eşleşmenin kategorisi üstte olacak şekilde; arşiv her zaman en altta.
  const term = scoped && one.groups.length ? scoped.rest : q;
  // Grup içinde de yazıya en yakın olan üstte; eşitlerde sunucunun sırası (yeni kayıt önce / ada göre) korunur.
  const near = (g: Group): Group => ({ ...g, hits: g.hits.map((h, i) => ({ h, i, s: hitScore(term, h.title, h.meta) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.h) });
  const best = (g: Group) => (g.key === 'archived' ? -1 : Math.max(...g.hits.map((h) => hitScore(term, h.title, h.meta))));
  const sorted = records.groups.map((g, i) => ({ g, i, s: best(g) })).sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => near(x.g));
  const groups: Group[] = q ? [{ key: 'actions', hits: actions }, { key: 'pages', hits: pages }, ...sorted].filter((g) => g.hits.length) : [];
  return { q, groups, loading, ready: q.length >= 2, failed: records.failed };
}
