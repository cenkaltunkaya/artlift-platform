'use client';
import { LIST_CAP } from '@artlift/shared';
import { ListCapNote } from '@/components/list-cap-note';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, ClipboardCheck, FileText, HardHat, ShieldAlert } from 'lucide-react';
import { FieldCharges } from '@/components/account/field-charges';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { MoneyInput, useMoney } from '@/components/account/parts';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import type { MissingPrice, RedLabelHold, RepairQuote, WorkOrderBilling } from '@/lib/account';
import { api, ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { normDecimal, todayIso, useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { MonthEndTabs } from '@/components/section-tabs';

type Tab = 'maintenance' | 'redLabel' | 'repair' | 'workOrders' | 'fieldCharges';

function MissingPriceList() {
  const t = useTranslations('account.pending');
  const can = useCan();
  const qc = useQueryClient();
  const d = useDate();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['account', 'missing-price'], queryFn: () => api<MissingPrice[]>('/account/missing-price') });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (m: MissingPrice) => {
    setBusy(m.id);
    try {
      const r = await post<{ skipped: string | null }>(`/account/maintenance/${m.id}/price`, { price: normDecimal(prices[m.id]) ?? prices[m.id] });
      if (r.skipped === 'RED_LABEL') toast.warning(t('priceSavedRedLabel'));
      else toast.success(t('priceSaved'));
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  if (q.isLoading) return <Skeleton className="m-4 h-32" />;
  if (!q.data?.length) return <EmptyState icon={<ClipboardCheck />} title={t('noMissing')} />;
  return (
    <>
    <ul className="divide-y divide-line">
      {q.data.map((m) => (
        <li key={m.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{m.customer.name}</span>
            <span className="block text-[0.8125rem] text-muted">
              {m.building.name} · {m.elevator.name} ({m.elevator.code}) · {m.period} · {m.number ?? ''} · {d.date(m.completedAt)}
            </span>
          </span>
          {can('account.manage') && (
            <span className="flex gap-2">
              <MoneyInput aria-label={t('priceFor', { name: `${m.building.name} ${m.elevator.name}` })} placeholder={t('price')} value={prices[m.id] ?? ''} onChange={(e) => setPrices({ ...prices, [m.id]: e.target.value })} className="w-36" />
              <Button loading={busy === m.id} disabled={!prices[m.id]} onClick={() => save(m)}>
                {t('savePrice')}
              </Button>
            </span>
          )}
        </li>
      ))}
    </ul>
    <ListCapNote count={q.data?.length} cap={LIST_CAP.missingPrice} />
    </>
  );
}

/**
 * Kırmızı etiket – onay bekleyen bakımlar (hata 6): borç kendiliğinden yazılmadı; ofis her bakım için "yine de yaz" veya
 * "yazma" seçer. Karar bir kez verilir.
 */
function RedLabelHolds() {
  const t = useTranslations('account.pending');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const d = useDate();
  const day = useDay();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['account', 'red-label-holds'], queryFn: () => api<RedLabelHold[]>('/account/red-label-holds') });
  const [open, setOpen] = useState<{ m: RedLabelHold; decision: 'CHARGE' | 'WAIVE' } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!open) return;
    setBusy(true);
    try {
      await post(`/account/maintenance/${open.m.id}/red-label`, { decision: open.decision, note });
      toast.success(open.decision === 'CHARGE' ? t('charged') : t('waived'));
      void qc.invalidateQueries({ queryKey: ['account'] });
      setOpen(null);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <Skeleton className="m-4 h-32" />;
  if (!q.data?.length) return <EmptyState icon={<ShieldAlert />} title={t('noRedLabel')} />;
  return (
    <>
      <div className="border-b border-line p-3">
        <Alert tone="warning">{t('redLabelIntro')}</Alert>
      </div>
      <ul className="divide-y divide-line">
        {q.data.map((m) => (
          <li key={m.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{m.customer.name}</span>
                <Badge tone="danger">{t('redLabelBadge')}</Badge>
              </span>
              <span className="block text-[0.8125rem] text-muted">
                {m.building.name} · {m.elevator.name} ({m.elevator.code}) · {m.period} · {m.number ?? ''} · {d.date(m.completedAt)}
              </span>
              <Link href={`/inspections/${m.inspection.id}`} className="block text-[0.8125rem] text-brand hover:underline">
                {t('redLabelInspection', { number: m.inspection.number })}
                {m.inspection.fixDeadline ? ` · ${t('redLabelFix', { date: day(m.inspection.fixDeadline) })}` : ''}
              </Link>
            </span>
            {can('account.manage') && (
              <span className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => (setNote(''), setOpen({ m, decision: 'WAIVE' }))}>
                  {t('waive')}
                </Button>
                <Button variant="secondary" onClick={() => (setNote(''), setOpen({ m, decision: 'CHARGE' }))}>
                  {t('chargeAnyway')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <ListCapNote count={q.data?.length} cap={LIST_CAP.redLabelHolds} />
      <Dialog
        open={!!open}
        onOpenChange={(o) => !o && !busy && setOpen(null)}
        title={open ? t('decisionTitle', { elevator: `${open.m.building.name} ${open.m.elevator.name}`, decision: open.decision === 'CHARGE' ? t('chargeAnyway') : t('waive') }) : ''}
        description={open?.decision === 'CHARGE' ? t('chargeText') : t('waiveText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={save}>
              {open?.decision === 'CHARGE' ? t('chargeAnyway') : t('waive')}
            </Button>
          </>
        }
      >
        <Field label={t('decisionNote')}>{(id) => <Textarea id={id} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </Dialog>
    </>
  );
}

function RepairQuotes() {
  const t = useTranslations('account.pending');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const money = useMoney();
  const d = useDate();
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['account', 'repair-quotes'], queryFn: () => api<RepairQuote[]>('/account/repair-quotes') });
  const [open, setOpen] = useState<RepairQuote | null>(null);
  const [net, setNet] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayIso());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!open) return;
    setBusy(true);
    setErrors({});
    try {
      const n = normDecimal(net);
      await post(`/account/quotes/${open.id}/work-done`, { ...(n && n !== Number(open.netTotal).toFixed(2) ? { netAmount: n } : {}), reason, entryDate: date });
      toast.success(t('workDoneSaved'));
      void qc.invalidateQueries({ queryKey: ['account'] });
      setOpen(null);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setErrors(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (q.isLoading) return <Skeleton className="m-4 h-32" />;
  if (!q.data?.length) return <EmptyState icon={<FileText />} title={t('noRepair')} />;
  return (
    <>
      <ul className="divide-y divide-line">
        {q.data.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <Link href={`/quotes/${r.id}`} className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">{r.revision ? `${r.number} / Rev.${r.revision}` : r.number}</span>
                <span className="font-medium">{r.customer.name}</span>
                {r.faultId && <Badge>{t('fromFault')}</Badge>}
              </span>
              <span className="block truncate text-[0.8125rem] text-muted">
                {[r.title, r.building?.name, r.decidedAt ? t('approvedOn', { date: d.date(r.decidedAt) }) : null].filter(Boolean).join(' · ')}
              </span>
            </Link>
            <span className="font-semibold tabular-nums">{money(r.grandTotal)}</span>
            {can('account.manage') && r.type === 'PARTS' && !r.faultId ? (
              // Yedek parça satışı teklif ekranından teslim edilir: stoktan düşüş ve borç birlikte yazılır.
              <LinkButton variant="secondary" href={`/quotes/${r.id}?deliver=1`}>
                {t('deliver')}
              </LinkButton>
            ) : can('account.manage') && (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(r);
                  setNet(r.netTotal);
                  setReason('');
                  setDate(todayIso());
                }}
              >
                {t('workDone')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ListCapNote count={q.data?.length} cap={LIST_CAP.repairQuotes} />
      <Dialog
        open={!!open}
        onOpenChange={(o) => !o && !busy && setOpen(null)}
        title={t('workDoneTitle', { number: open?.number ?? '' })}
        description={t('workDoneText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={save}>
              {t('workDoneConfirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('netAmount')} hint={open ? t('netAmountHint', { amount: money(open.netTotal) }) : undefined} error={errors.netAmount}>
            {(id, dd) => <MoneyInput id={id} aria-describedby={dd} value={net} onChange={(e) => setNet(e.target.value)} />}
          </Field>
          <Field label={t('reducedReason')} error={errors.reason}>
            {(id, dd) => <Textarea id={id} aria-describedby={dd} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <Field label={t('date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
      </Dialog>
    </>
  );
}

function WorkOrders() {
  const t = useTranslations('account.pending');
  const money = useMoney();
  const q = useQuery({ queryKey: ['account', 'work-orders'], queryFn: () => api<WorkOrderBilling[]>('/account/work-orders') });
  if (q.isLoading) return <Skeleton className="m-4 h-32" />;
  if (!q.data?.length) return <EmptyState icon={<HardHat />} title={t('noWorkOrders')} />;
  return (
    <>
    <ul className="divide-y divide-line">
      {q.data.map((w) => (
        <li key={w.id}>
          <Link href={`/work-orders/${w.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-canvas/60 sm:flex-row sm:items-center sm:gap-4">
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">{w.number}</span>
                <span className="font-medium">{w.customer?.name}</span>
                <Badge tone={w.billingStatus === 'PENDING' ? 'warning' : 'brand'}>{t(`billing.${w.billingStatus}`)}</Badge>
              </span>
              <span className="block truncate text-[0.8125rem] text-muted">{w.title}</span>
            </span>
            <span className="text-sm tabular-nums text-muted">
              {t('woAmounts', { total: money(w.total.total), charged: money(w.charged.total), remaining: money(w.remaining.total) })}
            </span>
          </Link>
        </li>
      ))}
    </ul>
    <ListCapNote count={q.data?.length} cap={LIST_CAP.workOrderBilling} />
    </>
  );
}

function Pending() {
  const t = useTranslations('account.pending');
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'maintenance');
  return (
    <div className="flex flex-col gap-4">
      <MonthEndTabs />
      <PageHeader icon={<BookOpenCheck />} title={t('title')} description={t('description')} />
      <div role="tablist" className="flex gap-1 overflow-x-auto rounded-lg bg-canvas p-1">
        {(['maintenance', 'redLabel', 'repair', 'workOrders', 'fieldCharges'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-10 shrink-0 flex-1 rounded-md px-3 text-sm font-medium whitespace-nowrap', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}>
            {t(`tab.${k}`)}
          </button>
        ))}
      </div>
      <Card>
        {tab === 'maintenance' && <MissingPriceList />}
        {tab === 'redLabel' && <RedLabelHolds />}
        {tab === 'repair' && <RepairQuotes />}
        {tab === 'workOrders' && <WorkOrders />}
        {tab === 'fieldCharges' && <FieldCharges />}
      </Card>
    </div>
  );
}

export default function PendingPage() {
  return (
    <Suspense>
      <Pending />
    </Suspense>
  );
}
