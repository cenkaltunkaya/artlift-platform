'use client';
import { formatDecimalInput, HOLD_REASONS, WORK_ORDER_PRIORITIES, type HoldReason, type WorkOrderPriority } from '@artlift/shared';
import { Lock, PackageMinus, PackagePlus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { MaterialSearch } from '@/components/stock/material-search';
import { Qty } from '@/components/stock/badges';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { ApiError, post, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { todayIso, useDay, useQuoteFormat } from '@/lib/quotes';
import { TechnicianMultiSelect, TechnicianSelect, useTechnicianOptions } from '@/components/faults/assign-picker';
import { toNumber, useStockFormat } from '@/lib/stock';
import { FIELD_OPEN, newClientId, type WorkOrderDetail } from '@/lib/work-orders';
import { useRefreshWorkOrder } from './sections';

/** Planlama: sorumlu teknisyen + yardımcılar ve planlanan tarihler. */
export function PlanDialog({
  w,
  open,
  onOpenChange,
}: {
  w: WorkOrderDetail;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations('workOrders.plan');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const day = useDay();
  const [responsibleId, setResponsibleId] = useState(w.responsible?.id ?? '');
  const [helperIds, setHelperIds] = useState<string[]>(
    w.members.filter((m) => m.role === 'HELPER').map((m) => m.user.id),
  );
  const [start, setStart] = useState(w.plannedStart ?? todayIso());
  const [end, setEnd] = useState(w.plannedEnd ?? '');
  const [priority, setPriority] = useState<WorkOrderPriority>(w.priority ?? 'NORMAL');
  const tp = useTranslations('workOrders.priority');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!responsibleId && /^\d{4}-\d{2}-\d{2}$/.test(start) && (!end || end >= start);
  // 19.12.2026: seçilen kişi planlanan günlerde onaylı izindeyse uyarı (kayıt engellenmez).
  const range = { from: ready ? start : null, to: ready ? end || start : null };
  const options = useTechnicianOptions({ enabled: open && ready, ...range });
  const names = Object.fromEntries(w.members.map((m) => [m.user.id, fullName(m.user)]));
  const away = (options.data ?? []).filter((o) => o.onLeave && (o.id === responsibleId || helperIds.includes(o.id)));
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={t('title')}
      description={t('text')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await put<{ leaveConflicts?: unknown[] }>(`/work-orders/${w.id}/plan`, {
                  responsibleId,
                  helperIds: helperIds.filter((x) => x !== responsibleId),
                  plannedStart: start,
                  plannedEnd: end || null,
                  priority,
                  version: w.version,
                });
                if (r?.leaveConflicts?.length) toast.warning(t('savedOnLeave', { count: r.leaveConflicts.length }));
                else toast.success(t('saved'));
                refresh();
                onOpenChange(false);
              } catch (e) {
                if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') refresh();
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('start')}>
            {(id) => <Input id={id} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}
          </Field>
          <Field label={t('end')} hint={t('endHint')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                type="date"
                value={end}
                min={start}
                aria-invalid={!!end && end < start}
                onChange={(e) => setEnd(e.target.value)}
              />
            )}
          </Field>
        </div>
        {w.redLabel?.fixDeadline && (
          <Alert tone={(end || start) > w.redLabel.fixDeadline ? 'warning' : 'brand'}>
            <span data-testid="plan-red-label">{t((end || start) > w.redLabel.fixDeadline ? 'redLabelLate' : 'redLabelInfo', { date: day(w.redLabel.fixDeadline) })}</span>
          </Alert>
        )}
        <div className="flex flex-col gap-1.5">
          <span id={`wo-priority-${w.id}`} className="text-sm font-medium">
            {t('priority')}
          </span>
          <div role="radiogroup" aria-labelledby={`wo-priority-${w.id}`} className="grid grid-cols-3 gap-2">
            {WORK_ORDER_PRIORITIES.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={priority === k}
                onClick={() => setPriority(k)}
                className={cn(
                  'min-h-11 rounded-lg border px-2 text-sm font-medium',
                  priority === k
                    ? k === 'URGENT'
                      ? 'border-danger bg-danger-soft text-danger'
                      : k === 'IMPORTANT'
                        ? 'border-warning bg-warning-soft text-warning'
                        : 'border-brand bg-brand-soft text-brand-strong'
                    : 'border-line text-muted',
                )}
              >
                {tp(k)}
              </button>
            ))}
          </div>
        </div>
        <Field label={t('responsible')} hint={t('responsibleHint')}>
          {(id, d) => (
            <TechnicianSelect
              id={id}
              describedBy={d}
              value={responsibleId}
              onChange={(v) => {
                setResponsibleId(v);
                setHelperIds((ids) => ids.filter((x) => x !== v));
              }}
              selectedName={names[responsibleId] ?? null}
              {...range}
              title={t('responsible')}
            />
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('helpers')}</span>
          <TechnicianMultiSelect label={t('helpers')} values={helperIds} onChange={setHelperIds} exclude={responsibleId ? [responsibleId] : []} names={names} {...range} />
        </div>
        {away.length > 0 && (
          <Alert tone="warning">
            {t('onLeaveWarning', { names: away.map((o) => (o.leave ? `${fullName(o)} (${day(o.leave.startDate)} – ${day(o.leave.endDate)})` : fullName(o))).join(', ') })}
          </Alert>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** Beklemeye alma: sebep zorunlu; "Müşteri bekleniyor"da bekleyen müşteri işleri yöneticiye SMS ile gider. */
export function HoldDialog({
  w,
  open,
  onOpenChange,
}: {
  w: WorkOrderDetail;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations('workOrders.holdDialog');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const [reason, setReason] = useState<HoldReason>(
    w.customerTasks.some((x) => x.status === 'PENDING') ? 'CUSTOMER' : 'MATERIAL',
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = w.customerTasks.filter((x) => x.status === 'PENDING');
  const ready = reason !== 'OTHER' || note.trim().length >= 3;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title')}
      description={t('text')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await post<WorkOrderDetail & { smsSent: boolean }>(`/work-orders/${w.id}/hold`, {
                  reason,
                  note: note.trim(),
                });
                toast.success(r.smsSent ? t('doneSms') : t('done'));
                refresh();
                onOpenChange(false);
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label={t('reason')} className="flex flex-col gap-2">
          {HOLD_REASONS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={reason === k}
              onClick={() => setReason(k)}
              className={cn(
                'min-h-11 rounded-lg border px-3 text-start text-sm font-medium',
                reason === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line',
              )}
            >
              {tw(`hold.${k}`)}
            </button>
          ))}
        </div>
        {reason === 'CUSTOMER' && (
          <Alert tone="brand">
            {pending.length
              ? t('customerSms', { tasks: pending.map((x) => x.title).join(', ') })
              : t('customerNoTasks')}
          </Alert>
        )}
        <Field label={reason === 'OTHER' ? t('noteRequired') : t('note')}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
          )}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

type Mode = 'dispatch' | 'return';

/** Sevk (merkez depodan işe) ve iade (işten merkez depoya) penceresi; kısmi miktar girilebilir. */
function MaterialMoveDialog({ w, mode, onClose }: { w: WorkOrderDetail; mode: Mode; onClose: () => void }) {
  const t = useTranslations('workOrders.materials');
  const tc = useTranslations('common');
  const locale = useLocale();
  const f = useStockFormat();
  const errorText = useErrorText();
  const refresh = useRefreshWorkOrder(w.id);
  const base = w.materials.filter((m) => (mode === 'dispatch' ? true : m.onSite > 0));
  const [rows, setRows] = useState(
    base.map((m) => ({
      materialId: m.material.id,
      name: m.material.name,
      code: m.material.code,
      unit: m.material.unit,
      max: mode === 'return' ? m.onSite : null,
      hint: mode === 'dispatch' ? m.centralAvailable : m.onSite,
      qty: mode === 'dispatch' && m.toDispatch > 0 ? formatDecimalInput(m.toDispatch, locale, 0) : '',
    })),
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientId] = useState(newClientId);
  const lines = rows.filter((r) => toNumber(r.qty) > 0);
  const invalid = rows.some(
    (r) => r.qty.trim() && (!(toNumber(r.qty) >= 0) || (r.max !== null && toNumber(r.qty) > r.max)),
  );
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={mode === 'dispatch' ? t('dispatchTitle') : t('returnTitle')}
      description={mode === 'dispatch' ? t('dispatchText') : t('returnText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!lines.length || invalid}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await post(`/work-orders/${w.id}/${mode === 'dispatch' ? 'dispatch' : 'return'}`, {
                  clientId,
                  lines: lines.map((l) => ({ materialId: l.materialId, quantity: String(toNumber(l.qty)) })),
                  note: note.trim(),
                });
                toast.success(mode === 'dispatch' ? t('dispatched') : t('returnedToast'));
                refresh();
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {mode === 'dispatch' ? t('dispatchConfirm') : t('returnConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {rows.length === 0 && (
          <p className="text-sm text-muted">{mode === 'dispatch' ? t('noLines') : t('nothingOnSite')}</p>
        )}
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r, i) => (
            <li key={r.materialId} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{r.name}</span>
                <span className="block text-xs text-muted">
                  {r.code} ·{' '}
                  {mode === 'dispatch'
                    ? t('centralHas', { qty: f.qtyUnit(r.hint, r.unit) })
                    : t('onSiteHas', { qty: f.qtyUnit(r.hint, r.unit) })}
                </span>
              </span>
              <Input
                aria-label={t('qtyOf', { name: r.name })}
                inputMode="decimal"
                value={r.qty}
                placeholder="0"
                aria-invalid={r.max !== null && toNumber(r.qty) > r.max}
                onChange={(e) =>
                  setRows((rs) => rs.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))
                }
                className="h-11 w-20! text-end tabular-nums"
                dir="ltr"
              />
              <span className="w-10 text-xs text-muted">{f.unit(r.unit)}</span>
            </li>
          ))}
        </ul>
        {mode === 'dispatch' && (
          <MaterialSearch
            label={t('addOutOfQuote')}
            exclude={rows.map((r) => r.materialId)}
            onPick={(m) =>
              setRows((rs) => [
                ...rs,
                { materialId: m.id, name: m.name, code: m.code, unit: m.unit, max: null, hint: 0, qty: '1' },
              ])
            }
          />
        )}
        <Field label={t('note')}>
          {(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Malzeme ihtiyaç listesi: teklifteki, sevk edilen, iade, kullanılan, eksik ve merkez depodaki miktar.
 * Maliyet sütunları yalnızca yanıtta varsa (workorder.view_cost) görünür.
 */
export function MaterialsCard({ w }: { w: WorkOrderDetail }) {
  const t = useTranslations('workOrders.materials');
  const qf = useQuoteFormat();
  const [mode, setMode] = useState<Mode | null>(null);
  const withCost = w.materials.some((m) => 'unitCost' in m) || !!w.costs;
  // urun-15: depo görevlisi (workorder.dispatch) yalnız sevk/iade yapar.
  const canMove = w.permissions.manage || !!w.permissions.dispatch;
  const canDispatch = canMove && FIELD_OPEN.includes(w.status);
  const canReturn =
    canMove &&
    [...FIELD_OPEN, 'COMPLETED', 'CANCELLED'].includes(w.status) &&
    w.materials.some((m) => m.onSite > 0);
  const cols = ['quoted', 'dispatched', 'returned', 'used', 'missing', 'central'] as const;
  return (
    <Card>
      <CardHeader
        title={t('title')}
        description={w.materialMissing ? t('missingInfo') : t('description')}
        actions={
          (canDispatch || canReturn) && (
            <>
              {canDispatch && (
                <Button size="sm" onClick={() => setMode('dispatch')}>
                  <PackagePlus className="size-4" aria-hidden />
                  {t('dispatch')}
                </Button>
              )}
              {canReturn && (
                <Button size="sm" variant="secondary" onClick={() => setMode('return')}>
                  <PackageMinus className="size-4" aria-hidden />
                  {t('return')}
                </Button>
              )}
            </>
          )
        }
      />
      {w.materials.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted">{t('empty')}</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="px-4 py-2.5 text-start font-medium">{t('col.material')}</th>
                  {cols.map((c) => (
                    <th key={c} className="px-3 py-2.5 text-end font-medium">
                      {t(`col.${c}`)}
                    </th>
                  ))}
                  {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.cost')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {w.materials.map((m) => (
                  <tr key={m.id} className={cn(m.missing > 0 && 'bg-danger-soft/30')}>
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{m.material.name}</span>
                      {m.outOfQuote && (
                        <Badge tone="warning" className="ms-2">
                          {t('outOfQuote')}
                        </Badge>
                      )}
                      <span className="block font-mono text-xs text-muted">{m.material.code}</span>
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <Qty value={m.quoted} />
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <Qty value={m.dispatched} />
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <Qty value={m.returned} />
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <Qty value={m.used} unit={m.material.unit} />
                      {m.vehicleUsed > 0 && (
                        <span className="block text-xs text-muted">
                          {t('fromVehicle', { qty: m.vehicleUsed })}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      {m.missing > 0 ? (
                        <Badge tone="danger">{t('missingN', { qty: m.missing })}</Badge>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-end">
                      <Qty value={m.centralAvailable} />
                    </td>
                    {withCost && (
                      <td className="px-4 py-2.5 text-end whitespace-nowrap tabular-nums text-muted">
                        {m.cost ? qf.money(m.cost) : '—'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line md:hidden">
            {w.materials.map((m) => (
              <li key={m.id} className={cn('px-4 py-3 text-sm', m.missing > 0 && 'bg-danger-soft/30')}>
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {m.material.name}
                  {m.outOfQuote && <Badge tone="warning">{t('outOfQuote')}</Badge>}
                  {m.missing > 0 && <Badge tone="danger">{t('missingN', { qty: m.missing })}</Badge>}
                </p>
                <p className="mt-1 grid grid-cols-3 gap-x-2 gap-y-0.5 text-note text-muted">
                  <span>
                    {t('col.quoted')}: <Qty value={m.quoted} />
                  </span>
                  <span>
                    {t('col.dispatched')}: <Qty value={m.dispatched} />
                  </span>
                  <span>
                    {t('col.returned')}: <Qty value={m.returned} />
                  </span>
                  <span>
                    {t('col.used')}: <Qty value={m.used} />
                  </span>
                  <span className="col-span-2">
                    {t('col.central')}: <Qty value={m.centralAvailable} />
                  </span>
                </p>
                {withCost && m.cost && (
                  <p className="text-note text-muted">
                    {t('col.cost')}: {qf.money(m.cost)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {w.costs && (
        <div className="m-4 rounded-lg border border-dashed border-warning/50 bg-warning-soft/40 p-3 text-sm">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-warning">
            <Lock className="size-3.5" aria-hidden />
            {t('internal')}
          </p>
          <dl className="grid gap-1 sm:grid-cols-2">
            {(
              [
                'quoteNetTotal',
                'quoteCostTotal',
                'extraQuotesNetTotal',
                'materialCost',
                'outOfQuoteMaterialCost',
              ] as const
            ).map((k) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-muted">{t(`cost.${k}`)}</dt>
                <dd className="tabular-nums">{qf.money(w.costs![k])}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {mode && <MaterialMoveDialog w={w} mode={mode} onClose={() => setMode(null)} />}
    </Card>
  );
}
