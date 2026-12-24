'use client';
import { useQuery } from '@tanstack/react-query';
import { Building, ChevronDown, ChevronRight, HardHat, History, PackageCheck, Replace, ShoppingBag, Siren, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import { RunStateBadge } from '@/components/faults/badges';
import { SiteRow } from '@/components/work-orders/site-cards';
import { WorkOrderStatusBadge } from '@/components/work-orders/badges';
import { api } from '@/lib/api';
import type { CustomerHistory, HistoryElevator, HistoryPart } from '@/lib/customer-history';
import { useDate } from '@/lib/format';
import { useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/cn';

/**
 * Cari kartı "İş geçmişi" (24.12.2026, Cenk: "carinin içinde yapılan bütün parça değişiklikleri, revizyon, tamir işleri,
 * yedek parçalar komple listelensin; açılır-kapanır menülerle"). Tek kart, içinde açılır-kapanır alt gruplar:
 * Aktif şantiyeler, Tamamlanan revizyonlar, Tamamlanan montajlar, Tamirat işleri, Arızalar (giderilmiş; eski ayrı "Geçmiş
 * arızalar" kartı), Parça değişimleri, Yedek parça satışları.
 * Her grup sunucuda kendi okuma iznine bağlı (yetkisiz grup yanıtta yok); boş grup gizlenir. İlk 5 satır, "Tümünü göster".
 */
const FIRST = 5;
const GROUPS = ['active', 'revisions', 'installations', 'repairs', 'faults', 'parts', 'partSales'] as const;
type GroupKey = (typeof GROUPS)[number];
const ICONS: Record<GroupKey, LucideIcon> = { active: HardHat, revisions: Replace, installations: Building, repairs: Wrench, faults: Siren, parts: PackageCheck, partSales: ShoppingBag };

export function CustomerHistoryCard({ customerId }: { customerId: string }) {
  const t = useTranslations('customers.history');
  const q = useQuery({ queryKey: ['customer-history', customerId], queryFn: () => api<CustomerHistory>(`/customers/${customerId}/history`) });
  const data = q.data;
  const shown = data ? GROUPS.filter((g) => (data[g]?.total ?? 0) > 0) : [];
  const [open, setOpen] = useState<Set<GroupKey> | null>(null);
  // İlk açılışta aktif şantiyeler (yoksa ilk dolu grup) açık gelir.
  const isOpen = (g: GroupKey) => (open ? open.has(g) : g === (shown.includes('active') ? 'active' : shown[0]));
  const toggle = (g: GroupKey) => {
    const cur = new Set(shown.filter(isOpen));
    if (cur.has(g)) cur.delete(g);
    else cur.add(g);
    setOpen(cur);
  };
  const active = data?.active?.total ?? 0;
  const done = shown.filter((g) => g !== 'active').reduce((n, g) => n + (data?.[g]?.total ?? 0), 0);
  return (
    <Card data-testid="customer-history">
      <CardHeader icon={<History />} title={t('title')} summary={data ? t('summary', { active, done }) : undefined} description={t('description')} />
      {!data ? (
        <p className="px-5 py-4 text-sm text-muted">{q.isError ? t('loadError') : '…'}</p>
      ) : !shown.length ? (
        <p className="px-5 py-4 text-sm text-muted">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-2 p-3 sm:p-4">
          {shown.map((g) => (
            <SubGroup key={g} group={g} total={data[g]!.total} loaded={data[g]!.items.length} open={isOpen(g)} onToggle={() => toggle(g)}>
              {(limit) => <Rows group={g} data={data} limit={limit} />}
            </SubGroup>
          ))}
        </div>
      )}
    </Card>
  );
}

function SubGroup({
  group,
  total,
  loaded,
  open,
  onToggle,
  children,
}: {
  group: GroupKey;
  total: number;
  loaded: number;
  open: boolean;
  onToggle: () => void;
  children: (limit: number) => ReactNode;
}) {
  const t = useTranslations('customers.history');
  const [all, setAll] = useState(false);
  const id = useId();
  const Icon = ICONS[group];
  return (
    <section className={cn('overflow-hidden rounded-lg border border-line', open && 'border-brand/40')} data-testid={`history-${group}`}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start hover:bg-canvas/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand"
        >
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4">
            <Icon />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t(`groups.${group}`)}</span>
          <Badge tone={group === 'active' ? 'warning' : 'neutral'}>{total}</Badge>
          <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </h3>
      {open && (
        <div id={id} className="border-t border-line">
          <ul className="divide-y divide-line">{children(all ? loaded : FIRST)}</ul>
          {loaded > FIRST && (
            <div className="border-t border-line px-3 py-2">
              <button type="button" className="min-h-11 tap-44 text-sm font-medium text-brand hover:underline" aria-expanded={all} onClick={() => setAll((a) => !a)}>
                {all ? t('showLess') : t('showAll', { count: total })}
              </button>
              {all && total > loaded && <p className="text-xs text-muted">{t('latestOnly', { count: loaded })}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const elevatorText = (els: HistoryElevator[]) => els.map((e) => `${e.building} – ${e.name}`).join(', ');

function usePartsText() {
  const f = useQuoteFormat();
  return (parts: HistoryPart[]) => parts.map((p) => `${p.name} × ${f.qty(p.quantity)}${p.unit ? ` ${f.unit(p.unit as 'PIECE')}` : ''}`).join(', ');
}

function Row({ href, title, badge, meta, end }: { href: string; title: ReactNode; badge?: ReactNode; meta: (string | null | false | undefined)[]; end?: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-14 items-center gap-3 px-3 py-2.5 hover:bg-canvas/60 sm:px-4">
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {title}
            {badge}
          </span>
          <span className="mt-0.5 line-clamp-2 text-[0.8125rem] break-words text-muted">{meta.filter(Boolean).join(' · ')}</span>
        </span>
        {end && <span className="shrink-0 text-end text-sm font-medium tabular-nums">{end}</span>}
        <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}

function Rows({ group, data, limit }: { group: GroupKey; data: CustomerHistory; limit: number }) {
  const t = useTranslations('customers.history');
  const d = useDate();
  const f = useQuoteFormat();
  const can = useCan();
  const partsText = usePartsText();
  switch (group) {
    case 'active':
      return data.active!.items.slice(0, limit).map((w) => <SiteRow key={w.id} w={w} canPlan={can('workorder.manage')} />);
    case 'revisions':
    case 'installations':
      return data[group]!.items.slice(0, limit).map((w) => (
        <Row
          key={w.id}
          href={`/work-orders/${w.id}`}
          title={<span className="font-mono font-medium">{w.number}</span>}
          badge={<WorkOrderStatusBadge status={w.status} holdReason={w.holdReason} />}
          meta={[
            w.title || null,
            elevatorText(w.elevators) || w.building.name,
            w.deliveredAt ? t('deliveredOn', { date: d.date(w.deliveredAt) }) : w.completedAt ? t('completedOn', { date: d.date(w.completedAt) }) : null,
            w.warrantyUntil && t('warrantyUntil', { date: d.date(w.warrantyUntil) }),
          ]}
        />
      ));
    case 'repairs':
      return data.repairs!.items.slice(0, limit).map((r) => (
        <Row
          key={r.id}
          href={`/quotes/${r.id}`}
          title={
            <>
              <span className="font-mono font-medium">{r.number}</span>
              {r.title && <span className="min-w-0 truncate">{r.title}</span>}
            </>
          }
          badge={<Badge tone={r.done ? 'success' : 'warning'}>{t(r.done ? 'repairDone' : 'repairPending')}</Badge>}
          meta={[
            elevatorText(r.elevators) || r.building,
            r.done ? t('doneOn', { date: d.date(r.workDoneAt) }) : t('approvedOn', { date: d.date(r.approvedAt) }),
            r.fault && t('faultRef', { number: r.fault.number }),
          ]}
          end={r.grandTotal !== null ? f.money(r.grandTotal, r.currency) : undefined}
        />
      ));
    case 'faults':
      return data.faults!.items.slice(0, limit).map((x) => (
        <Row
          key={x.id}
          href={`/faults/${x.id}`}
          title={
            <>
              <span className="font-mono font-medium">{x.number}</span>
              {x.description && <span className="min-w-0 truncate">{x.description}</span>}
            </>
          }
          badge={x.runState && <RunStateBadge state={x.runState} />}
          meta={[
            x.elevator && `${x.elevator.building} – ${x.elevator.name}`,
            d.dateTime(x.resolvedAt ?? x.createdAt),
            x.resolvedBy && t('resolvedBy', { name: x.resolvedBy }),
          ]}
        />
      ));
    case 'parts':
      return data.parts!.items.slice(0, limit).map((p) => (
        <Row
          key={`${p.source}-${p.id}`}
          href={p.source === 'FAULT' ? `/faults/${p.id}` : `/maintenance/${p.id}`}
          title={<span className="line-clamp-2 min-w-0 font-medium">{partsText(p.parts)}</span>}
          meta={[
            t(p.source === 'FAULT' ? 'fromFault' : 'fromMaintenance', { number: p.number ?? '—' }),
            p.elevator && `${p.elevator.building} – ${p.elevator.name}`,
            d.date(p.date),
            p.technician,
          ]}
        />
      ));
    case 'partSales':
      return data.partSales!.items.slice(0, limit).map((s) => (
        <Row
          key={s.id}
          href={`/quotes/${s.id}`}
          title={
            <>
              <span className="font-mono font-medium">{s.number}</span>
              {s.title && <span className="min-w-0 truncate">{s.title}</span>}
            </>
          }
          meta={[partsText(s.lines), t('deliveredOn', { date: d.date(s.deliveredAt) }), elevatorText(s.elevators) || s.building]}
          end={s.grandTotal !== null ? f.money(s.grandTotal, s.currency) : undefined}
        />
      ));
  }
}
