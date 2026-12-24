'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, Ban, CircleAlert, Link2, ListOrdered, Lock, Unlink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { ChainBlocker, ChainLink, ChainNodeType, ChainPlan, ChainRootType, ChainStep, ChainView } from '@artlift/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useQuoteFormat } from '@/lib/quotes';

type LinkType = ChainLink['type'];

/** Ayrıntı sayfası adresi (tür → yol). */
export const CHAIN_HREF: Record<LinkType, (id: string) => string> = {
  quote: (id) => `/quotes/${id}`,
  work_order: (id) => `/work-orders/${id}`,
  contract: (id) => `/contracts/${id}`,
  part_request: (id) => `/part-requests/${id}`,
  fault: (id) => `/faults/${id}`,
  maintenance: (id) => `/maintenance/${id}`,
  stock_movement: (id) => `/stock/movements/${id}`,
  account_entry: (id) => `/account/entries/${id}`,
  payment: (id) => `/account/payments/${id}`,
  customer: (id) => `/customers/${id}`,
  inspection: (id) => `/inspections/${id}`,
};

/** Durum adı: her türün kendi çevirisi (yoksa ham anahtar yerine genel ad). */
const STATUS_NS: Partial<Record<LinkType, string>> = {
  quote: 'quotes.status',
  work_order: 'workOrders.status',
  contract: 'contracts.status',
  part_request: 'partRequests.status',
  fault: 'faults.status',
  maintenance: 'maintenance.status',
  stock_movement: 'stock.movementType',
  account_entry: 'account.invoiceStatus',
  inspection: 'inspections.status',
};

export function useChainText() {
  const t = useTranslations('chain');
  const root = useTranslations();
  const f = useQuoteFormat();
  const status = (type: LinkType, s: string) => {
    if (s === 'REVERSED' || s === 'ARCHIVED' || (type === 'payment' && s === 'ACTIVE') || (type === 'customer' && s === 'ACTIVE')) return t(`status.${s}`);
    const ns = STATUS_NS[type];
    return ns && root.has(`${ns}.${s}`) ? root(`${ns}.${s}`) : s;
  };
  /** Adımın ne yapacağını anlatan satır(lar). */
  const effect = (s: ChainStep): ReactNode[] => {
    const out: ReactNode[] = [];
    if (s.stock?.length)
      for (const l of s.stock)
        out.push(
          t(l.quantity >= 0 ? 'effect.stockBack' : 'effect.stockOut', {
            depot: l.depot,
            qty: f.qty(Math.abs(l.quantity)),
            unit: f.unit(l.unit as 'PIECE'),
            name: l.name,
          }),
        );
    if (s.money)
      out.push(
        t(s.type === 'payment' ? 'effect.paymentBack' : s.money.direction === 'CREDIT' ? 'effect.debtBack' : 'effect.creditBack', {
          amount: f.money(s.money.amount, s.money.currency),
          customer: s.money.customer,
        }),
      );
    else if (s.action === 'REVERSE_HIDE' && (s.type === 'account_entry' || s.type === 'payment')) out.push(t('effect.moneyHidden'));
    out.push(t(`action.${s.action}`));
    return out;
  };
  const blocker = (b: ChainBlocker) => t(`blocker.${b.code}`, { number: b.number, ref: b.ref?.number ?? '' });
  return { t, status, effect, blocker, type: (x: LinkType) => t(`type.${x}`) };
}

/** Planın adımları (sıra numarasıyla), engeller ve eksik izinler: bant ve onay penceresi aynı listeyi kullanır. */
export function ChainPlanList({ plan, compact = false }: { plan: ChainPlan; compact?: boolean }) {
  const c = useChainText();
  return (
    <div className="flex flex-col gap-3">
      {plan.blockers.length > 0 && (
        <Alert tone="danger">
          <p className="font-medium">{c.t('blockedTitle')}</p>
          <ul className="mt-1 flex flex-col gap-1" data-testid="chain-blockers">
            {plan.blockers.map((b, i) => (
              <li key={`${b.id}-${b.code}-${i}`} className="flex items-start gap-1.5">
                <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0">
                  {c.blocker(b)}{' '}
                  {b.ref && (
                    <Link href={CHAIN_HREF[b.ref.type](b.ref.id)} className="font-medium whitespace-nowrap underline">
                      {c.t('openRef', { number: b.ref.number })}
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {plan.missingPermissions.length > 0 && (
        <Alert tone="warning">
          {c.t('missingPermissions')}{' '}
          <span className="font-medium">{plan.missingPermissions.map((p) => c.t.has(`permission.${p.replace('.', '_')}`) ? c.t(`permission.${p.replace('.', '_')}`) : p).join(', ')}</span>
        </Alert>
      )}
      <ol className="flex flex-col divide-y divide-line rounded-lg border border-line" data-testid="chain-steps">
        {plan.steps.map((s) => (
          <li key={`${s.type}-${s.id}`} className="flex gap-3 px-3 py-2.5">
            <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold', s.permitted ? 'bg-brand-soft text-brand' : 'bg-warning-soft text-warning')}>
              {s.order}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-muted">{c.type(s.type)}</span>
                <Link href={CHAIN_HREF[s.type](s.id)} className="font-mono font-medium whitespace-nowrap text-brand hover:underline">
                  {s.number}
                </Link>
                <Badge>{c.status(s.type, s.status)}</Badge>
              </div>
              {!compact && s.title && <p className="mt-0.5 truncate text-muted">{s.title}</p>}
              <ul className="mt-1 flex flex-col gap-0.5 text-ink">
                {c.effect(s).map((e, i) => (
                  <li key={i} className="flex gap-1.5">
                    <ArrowDownToLine className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0">{e}</span>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * "Zincirle iptal et / sil" onay penceresi (docs/01 "Bağlı kayıtlar ve zincirle iptal"): hangi kaydın hangi sırayla iptal
 * edileceği, hangi stoğun depoya geri gireceği, hangi borcun ters kaydının yazılacağı tek tek listelenir. Engel ya da
 * eksik izin varsa onay düğmesi kapalıdır. Tek işlemde yapılır (hepsi ya da hiçbiri).
 */
export function ChainDialog({
  open,
  onOpenChange,
  type,
  id,
  view,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  type: ChainRootType;
  id: string;
  view: ChainView;
  onDone: () => void;
}) {
  const c = useChainText();
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = view.plan;
  const run = async () => {
    setBusy(true);
    try {
      const r = await post<{ steps: number; warnings: string[] }>(`/chain/${type}/${id}/run`, { planHash: plan.planHash, reason: reason.trim() });
      await qc.invalidateQueries();
      toast.success(c.t('doneToast', { count: r.steps }));
      if (r.warnings.includes('BAYT_CORRECTION_REQUIRED')) toast.warning(c.t('baytWarning'));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
      void qc.invalidateQueries({ queryKey: ['chain', type, id] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      tone="danger"
      size="lg"
      icon={<Unlink />}
      title={c.t('dialogTitle', { number: view.root.number })}
      description={plan.canRun ? c.t('dialogText', { count: plan.steps.length }) : c.t('dialogBlocked')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={!plan.canRun} onClick={run} data-testid="chain-confirm">
            {c.t('confirm', { count: plan.steps.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ChainPlanList plan={plan} />
        {plan.canRun && (
          <>
            <p className="text-sm text-muted">{c.t('restoreHint')}</p>
            <Field label={c.t('reason')} hint={c.t('reasonHint')}>
              {(fid, d) => <Textarea id={fid} aria-describedby={d} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}

const RELATION_ORDER = { source: 0, dependent: 1, related: 2 } as const;

/**
 * Ayrıntı sayfasının üstündeki "Bağlı kayıtlar" bandı: bu kayda bağlı her şey (numara, durum, bağlantı) ve kayıt
 * iptal/silinemiyorsa "önce şunu geri alın" sırası. Bağlı kaydı olmayan sayfada görünmez.
 */
export function LinkedRecordsBand({ type, id, listHref, canAct = true }: { type: ChainRootType; id: string; listHref: string; canAct?: boolean }) {
  const c = useChainText();
  const f = useQuoteFormat();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [showPlan, setShowPlan] = useState(false);
  const q = useQuery({ queryKey: ['chain', type, id], queryFn: () => api<ChainView>(`/chain/${type}/${id}`), retry: false });
  const v = q.data;
  if (!v || v.links.length === 0) return null;
  const links = [...v.links].sort((a, b) => RELATION_ORDER[a.relation] - RELATION_ORDER[b.relation]);
  const plan = v.plan;
  // 24.12.2026 denetim (ekran-masaustu-saha-15): bağlı kayıtların hepsi silinmişse ve geri alınacak bir şey kalmadıysa
  // bant hiç gösterilmez (silinmiş teklif "bağlı kayıt" diye en üstte durmasın). Silinmiş kökte bant bilgi için kalır.
  if (!v.root.deleted && links.every((l) => l.deleted) && plan.blockers.length === 0 && !plan.steps.some((s) => !(s.type === v.root.type && s.id === v.root.id))) return null;
  // Kökten önce geri alınacak bağlı halkalar (kökün kendi adımı hariç).
  const before = plan.steps.filter((s) => !(s.type === v.root.type && s.id === v.root.id));
  const blocked = plan.blockers.length > 0;
  return (
    <Card data-testid="linked-records">
      <CardHeader
        icon={<Link2 />}
        title={c.t('title', { count: links.length })}
        description={v.root.deleted ? c.t('rootDeleted') : before.length ? (blocked ? c.t('summaryBlocked') : c.t('summary', { count: before.length })) : c.t('summaryNone')}
        actions={
          canAct && !v.root.deleted && plan.steps.length > 0 && (before.length > 0 || blocked) ? (
            <Button variant="dangerOutline" size="sm" onClick={() => setOpen(true)} data-testid="chain-open">
              <Ban className="size-4" aria-hidden />
              {c.t('open')}
            </Button>
          ) : undefined
        }
      />
      <ul className="divide-y divide-line">
        {links.map((l) => (
          <li key={`${l.type}-${l.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted">
                <span className={cn('font-semibold tracking-wide uppercase', l.relation === 'source' ? 'text-info' : l.relation === 'dependent' ? 'text-warning' : 'text-muted')}>{c.t(`relation.${l.relation}`)}</span>
                <span aria-hidden> · </span>
                {c.type(l.type)}
              </p>
              <Link href={CHAIN_HREF[l.type](l.id)} className={cn('font-mono font-medium whitespace-nowrap text-brand hover:underline', l.deleted && 'line-through decoration-1')}>
                {l.number}
              </Link>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              {l.amount && <span className="tabular-nums">{f.money(l.amount, l.currency ?? 'TRY')}</span>}
              <Badge tone={l.deleted || ['CANCELLED', 'REVERSED', 'TERMINATED'].includes(l.status) ? 'neutral' : 'brand'}>{l.deleted ? c.t('deleted') : c.status(l.type, l.status)}</Badge>
            </div>
          </li>
        ))}
      </ul>
      {!v.root.deleted && (before.length > 0 || blocked) && (
        <div className="border-t border-line px-5 py-3">
          <button type="button" className="inline-flex items-center gap-1.5 tap-44 text-sm font-medium text-brand hover:underline" aria-expanded={showPlan} onClick={() => setShowPlan((s) => !s)}>
            {blocked ? <CircleAlert className="size-4 text-danger" aria-hidden /> : <ListOrdered className="size-4" aria-hidden />}
            {showPlan ? c.t('hideOrder') : c.t('showOrder')}
          </button>
          {showPlan && (
            <div className="mt-3">
              <ChainPlanList plan={plan} compact />
            </div>
          )}
        </div>
      )}
      {open && <ChainDialog open={open} onOpenChange={setOpen} type={type} id={id} view={v} onDone={() => router.push(listHref)} />}
    </Card>
  );
}

export type { ChainNodeType };
