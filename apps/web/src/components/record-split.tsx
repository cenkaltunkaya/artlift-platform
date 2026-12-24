'use client';
import { useQuery } from '@tanstack/react-query';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FaultFlags, FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { ProspectBadge } from '@/components/quotes/badges';
import { LabelBadge } from '@/components/registry/label-badge';
import { useWideScreen } from '@/components/ui/accordion';
import { Card, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useApprovalInboxLists } from '@/lib/approval-inbox';
import { cn } from '@/lib/cn';
import type { FaultRow } from '@/lib/faults';
import { fullName } from '@/lib/format';
import { elevatorLabel } from '@/lib/maintenance';
import { backEntry, navVersion, pathOf, subscribeNav } from '@/lib/nav-stack';
import { useIsCustomer } from '@/lib/session';
import type { Customer, Elevator, Page } from '@/lib/types';

/**
 * Ana-detay düzeni (denetim 24.12.2026, ekran-tablet-09): yatay tablette ve bilgisayarda (1024 px ve üstü) bir listeden
 * kayıt açılınca solda dar liste, sağda kaydın ayrıntısı durur; sıradaki kayda tek dokunuşla geçilir.
 * - Yalnız kayda o listeden gelindiyse açılır (gezinme yığını, lib/nav-stack.ts); bildirimden ya da başka bir karttan
 *   açılan kayıt eskisi gibi tam genişliktedir. Liste, geldiği sayfanın adresindeki süzgeçlerle gelir.
 * - Yandaki satırlar geçmişe adım eklemez (`replace`): "‹ Geri" her zaman listeye döner.
 * - "Listeyi gizle" bu cihazda hatırlanır. Telefon ve dikey tablet düzeni değişmez.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f-]{27}';
const LISTS = {
  '/faults': new RegExp(`^/faults/${UUID}$`),
  '/customers': new RegExp(`^/customers/${UUID}$`),
  '/elevators': new RegExp(`^/elevators/${UUID}$`),
  '/staff/approvals': new RegExp(`^/(part-requests|quotes|contracts|leave|advances|expenses|inspections|field-unprocessed)/${UUID}$`),
} as const;
type ListPath = keyof typeof LISTS;
type Split = { list: ListPath; query: string };

/** Açık sayfa bir listeden gelinen ayrıntıysa o liste ve süzgeci ("/faults", "region=Nilüfer"); değilse null. */
export function useRecordSplit(): Split | null {
  const pathname = usePathname();
  const wide = useWideScreen();
  const customer = useIsCustomer();
  useSyncExternalStore(subscribeNav, navVersion, () => 0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !wide || customer) return null;
  const list = (Object.keys(LISTS) as ListPath[]).find((k) => LISTS[k].test(pathname) && pathOf(backEntry()?.url ?? '') === k);
  return list ? { list, query: backEntry()!.url.split('?')[1] ?? '' } : null;
}

const HIDDEN_KEY = 'artlift.sideList.hidden';
const readHidden = () => {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Sayfa gövdesini sarar. Ağaç yapısı iki durumda da aynıdır: ekran dönünce ayrıntıdaki form yeniden kurulmaz. */
export function RecordSplit({ split, children }: { split: Split | null; children: ReactNode }) {
  const t = useTranslations('recordSplit');
  const [hidden, setHidden] = useState(readHidden);
  const toggle = (v: boolean) => {
    setHidden(v);
    try {
      localStorage.setItem(HIDDEN_KEY, v ? '1' : '0');
    } catch {
      /* gizli sekme: yalnız bu sayfa için */
    }
  };
  const open = !!split && !hidden;
  return (
    <div className={open ? 'grid grid-cols-[minmax(0,19rem)_minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] print:block' : undefined}>
      {open && (
        <aside aria-label={t('label')} data-testid="record-side-list" className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-xl print:hidden">
          <SideList split={split} onHide={() => toggle(true)} />
        </aside>
      )}
      <div className="min-w-0">
        {split && hidden && (
          <button type="button" onClick={() => toggle(false)} className="mb-3 inline-flex h-9 items-center gap-2 rounded-lg px-2 text-sm font-medium text-brand hover:bg-brand-soft print:hidden">
            <PanelLeftOpen className="size-4" aria-hidden />
            {t('show')}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

function SideList({ split, onHide }: { split: Split; onHide: () => void }) {
  const t = useTranslations('recordSplit');
  const title = useTranslations();
  const heading = { '/faults': 'faults.title', '/customers': 'customers.title', '/elevators': 'elevators.title', '/staff/approvals': 'hr.approvals.title' } as const;
  const q = split.query;
  return (
    <Card>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-t-xl border-b border-line bg-surface py-2 ps-4 pe-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">{title(heading[split.list])}</h2>
        <button type="button" onClick={onHide} aria-label={t('hide')} title={t('hide')} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink">
          <PanelLeftClose className="size-4" aria-hidden />
        </button>
      </div>
      {split.list === '/faults' ? <Faults query={q} /> : split.list === '/customers' ? <Customers query={q} /> : split.list === '/elevators' ? <Elevators query={q} /> : <Approvals />}
    </Card>
  );
}

type Item = { id: string; href: string; title: string; text?: string; badge?: ReactNode };

function Rows({ items, loading }: { items: Item[] | undefined; loading: boolean }) {
  const t = useTranslations('recordSplit');
  const pathname = usePathname();
  // Açık kayıt listede aşağıdaysa ilk açılışta görünür yere kayar (sayfa değil, yalnız liste kayar).
  const reveal = (el: HTMLAnchorElement | null) => {
    const box = el?.closest('aside');
    if (!el || !box || box.dataset.placed) return;
    box.dataset.placed = '1';
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top > box.clientHeight - 80) box.scrollTop = top - box.clientHeight / 2;
  };
  if (loading)
    return (
      <div className="flex flex-col gap-2 p-4">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    );
  if (!items?.length) return <p className="px-4 py-5 text-sm text-muted">{t('empty')}</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((x) => {
        const active = x.href === pathname;
        return (
          <li key={x.id}>
            <Link
              ref={active ? reveal : undefined}
              href={x.href}
              replace
              aria-current={active ? 'true' : undefined}
              className={cn('block min-h-14 px-4 py-2.5 hover:bg-canvas', active && 'bg-brand-soft hover:bg-brand-soft')}
            >
              <span className="line-clamp-2 text-sm font-medium">{x.title}</span>
              {x.text && <span className="block truncate text-xs text-muted">{x.text}</span>}
              {x.badge && <span className="mt-1 flex flex-wrap items-center gap-1">{x.badge}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const LIMIT = '50';
/** Liste sayfasının adresindeki süzgeçler; `rename` adresteki adı API'ninkine çevirir. */
function apiQuery(query: string, defaults: Record<string, string>, rename: Record<string, string> = {}) {
  const p = new URLSearchParams({ ...defaults, limit: LIMIT });
  for (const [k, v] of new URLSearchParams(query)) p.set(rename[k] ?? k, v);
  return p.toString();
}

function Faults({ query }: { query: string }) {
  const t = useTranslations('faults');
  const p = apiQuery(query, { tab: 'open' });
  const q = useQuery({ queryKey: ['faults', 'side', p], queryFn: () => api<Page<FaultRow>>(`/faults?${p}`), refetchInterval: 30_000 });
  return (
    <Rows
      loading={q.isLoading}
      items={q.data?.items.map((f) => ({
        id: f.id,
        href: `/faults/${f.id}`,
        title: elevatorLabel(f.elevator),
        text: [f.number, f.assignee ? fullName(f.assignee) : t('unassigned')].join(' · '),
        badge: (
          <>
            <FaultStatusBadge status={f.status} />
            <FaultFlags f={{ ...f, recentCount: 0 }} />
          </>
        ),
      }))}
    />
  );
}

function Customers({ query }: { query: string }) {
  const t = useTranslations('customers');
  const p = apiQuery(query, { archived: 'false', customerStatus: 'ACTIVE' }, { status: 'customerStatus' });
  const q = useQuery({ queryKey: ['customers', 'side', p], queryFn: () => api<Page<Customer>>(`/customers?${p}`) });
  return (
    <Rows
      loading={q.isLoading}
      items={q.data?.items.map((c) => ({
        id: c.id,
        href: `/customers/${c.id}`,
        title: c.name,
        text: t('counts', { buildings: c.buildingCount, elevators: c.elevatorCount }),
        badge: c.status === 'PROSPECT' ? <ProspectBadge status={c.status} /> : undefined,
      }))}
    />
  );
}

function Elevators({ query }: { query: string }) {
  const p = apiQuery(query, { archived: 'false' });
  const q = useQuery({ queryKey: ['elevators', 'side', p], queryFn: () => api<Page<Elevator>>(`/elevators?${p}`) });
  return (
    <Rows
      loading={q.isLoading}
      items={q.data?.items.map((e) => ({
        id: e.id,
        href: `/elevators/${e.id}`,
        title: `${e.building.name} – ${e.name}`,
        text: [e.code, e.building.region].filter(Boolean).join(' · '),
        badge: (
          <>
            <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
            <RunStateBadge state={e.runState} hideWorking />
          </>
        ),
      }))}
    />
  );
}

/** Onaylar: yalnız kendi ayrıntı sayfası olan türler (Onaylar sayfasındaki sırayla). */
function Approvals() {
  const t = useTranslations('hr.approvals');
  const { data: d, loading } = useApprovalInboxLists();
  const who = (u: { firstName: string; lastName: string } | null | undefined) => (u ? fullName(u) : '');
  const items: Item[] = [
    ...(d.parts?.items ?? []).map((r) => ({ id: r.id, href: `/part-requests/${r.id}`, title: `${r.building.name} – ${r.elevator.name}`, text: `${t('group.parts')} · ${r.fault.number}` })),
    ...(d.contractPrice?.items ?? []).map((k) => ({ id: k.id, href: `/contracts/${k.id}`, title: k.customer.name, text: `${t('group.contractPrice')} · ${k.number}` })),
    ...(d.quotes?.items ?? []).map((x) => ({ id: x.id, href: `/quotes/${x.id}`, title: x.customer.name, text: `${t(`quoteNext.${x.type}`)} · ${x.displayNumber}` })),
    ...(d.staff?.leaves ?? []).map((l) => ({ id: l.id, href: `/leave/${l.id}`, title: who(l.user), text: `${t('kind.leave')} · ${l.number}` })),
    ...(d.staff?.advances ?? []).map((a) => ({ id: a.id, href: `/advances/${a.id}`, title: who(a.user), text: `${t('kind.advance')} · ${a.number}` })),
    ...(d.staff?.expenses ?? []).map((e) => ({ id: e.id, href: `/expenses/${e.id}`, title: who(e.user), text: `${t('kind.expense')} · ${e.number}` })),
    ...(d.inspections?.items ?? []).map((r) => ({ id: r.id, href: `/inspections/${r.id}`, title: `${r.building.name} – ${r.elevator.name}`, text: `${t('kind.inspection')} · ${r.number}` })),
    ...(d.unprocessed?.items ?? []).map((r) => ({ id: r.id, href: `/field-unprocessed/${r.id}`, title: who(r.user), text: t('group.unprocessed') })),
  ];
  return <Rows loading={loading} items={items} />;
}
