'use client';
import { ConfirmDialog } from '@/components/confirm';
import { increaseByPercent } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowUpDown, Ban, ChevronDown, CirclePlay, FileSignature, FileText, Info, Pencil, Plus, RefreshCw, Tags, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { PdfButton } from '@/components/pdf-actions';
import { ContractStatusBadge, ProspectBadge, QuoteStatusBadge } from '@/components/quotes/badges';
import { SimpleDialog } from '@/components/quotes/quote-dialogs';
import { BackLink } from '@/components/registry/back-link';
import { Button, buttonClass, DangerActions } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { RecordTasksCard } from '@/components/tasks/record-tasks-card';
import { api, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, todayIso, useDay, useQuoteFormat, type ContractDetail, type ContractElevatorRow, type RenewalResult } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { Elevator, Page } from '@/lib/types';

type DialogKind = 'terminate' | 'prices' | 'add' | 'edit' | 'archive' | 'renew' | null;

export default function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('contracts.detail');
  const tsrc = useTranslations('contracts.source');
  const tk = useTranslations('contracts');
  const tq = useTranslations('quotes.type');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useQuoteFormat();
  const day = useDay();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [removeRow, setRemoveRow] = useState<ContractElevatorRow | null>(null);
  const [suggest, setSuggest] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const key = ['contract', id];
  const c = useQuery({ queryKey: key, queryFn: () => api<ContractDetail>(`/contracts/${id}`) });
  if (c.isLoading) return <Skeleton className="h-96" />;
  if (!c.data) return <EmptyState title={t('notFound')} action={<Link href="/contracts" className="text-brand hover:underline">{t('back')}</Link>} />;
  const x = c.data;
  const manage = can('contract.manage');
  const open = x.status === 'DRAFT' || x.status === 'ACTIVE';
  const current = x.elevators.filter((e) => !e.removedOn);
  const set = (n: ContractDetail) => {
    qc.setQueryData(key, { ...x, ...n, quotes: x.quotes });
    void qc.invalidateQueries({ queryKey: ['contracts'] });
    void qc.invalidateQueries({ queryKey: ['contract-of'] });
  };
  const activate = async () => {
    setBusy(true);
    try {
      set(await post<ContractDetail>(`/contracts/${id}/activate`));
      toast.success(t('activated'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const dismissReview = async () => {
    setBusy(true);
    try {
      await post(`/contracts/${id}/price-review/dismiss`, {});
      toast.success(tk('priceReviewDismissed'));
      await qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ['contracts'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Ar-Ge tur 8: açık yenileme teklifi varsa "Yenile" o teklifi açar (yenisi açılmaz).
  const openRenewal = x.quotes.find((q) => q.renewalPeriodStart && (q.status === 'DRAFT' || q.status === 'SENT' || q.status === 'APPROVED'));
  const canRenew = manage && can('quote.create') && (x.status === 'ACTIVE' || x.status === 'EXPIRED');
  const missingIdentity = current.filter((e) => !e.elevator.identityNo?.trim()).length;
  const reasonText = (r: string) => (t.has(`priceReason.${r}`) ? t(`priceReason.${r}`) : r);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/contracts">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4">
            <HeaderIcon>
              <FileSignature />
            </HeaderIcon>
            <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              <span className="font-mono">{x.number}</span>
              <ContractStatusBadge status={x.status} />
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <Link href={`/customers/${x.customer.id}`} className="text-brand hover:underline">
                {x.customer.name}
              </Link>
              <ProspectBadge status={x.customer.status} />·<span>{tsrc(x.source)}</span>
            </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
              <PdfButton url={`/api/v1/contracts/${id}/pdf`} filename={`${x.number}.pdf`} label={x.status === 'DRAFT' ? t('pdfPreview') : t('pdf')} />
              {canRenew &&
                (openRenewal ? (
                  <Link href={`/quotes/${openRenewal.id}`} className={buttonClass({ variant: 'secondary' })}>
                    <RefreshCw className="size-4" aria-hidden />
                    {t('renewOpen')}
                  </Link>
                ) : (
                  <Button variant="secondary" onClick={() => setDialog('renew')}>
                    <RefreshCw className="size-4" aria-hidden />
                    {t('renew')}
                  </Button>
                ))}
          {manage && (
            <>
              {x.status === 'DRAFT' && (
                <Button loading={busy} onClick={activate}>
                  <CirclePlay className="size-4" aria-hidden />
                  {t('activate')}
                </Button>
              )}
              {open && current.length > 0 && (
                <Button variant="secondary" onClick={() => setDialog('prices')}>
                  <Tags className="size-4" aria-hidden />
                  {t('priceChange')}
                </Button>
              )}
              <DangerActions>
                {(x.status === 'ACTIVE' || x.status === 'EXPIRED') && (
                  <Button variant="dangerOutline" onClick={() => setDialog('terminate')}>
                    <Ban className="size-4" aria-hidden />
                    {t('terminate')}
                  </Button>
                )}
              </DangerActions>
            </>
          )}
          </div>
        </div>
      </div>

      <LinkedRecordsBand type="contract" id={x.id} listHref="/contracts" />
      {x.status === 'TERMINATED' && <Alert tone="warning">{t('terminated', { date: day(x.terminatedOn), reason: x.terminationReason ?? '' })}</Alert>}
      {x.status === 'EXPIRED' && <Alert tone="warning">{t('expired')}</Alert>}
      {x.status === 'DRAFT' && <Alert tone="brand">{t('draftInfo')}</Alert>}
      {x.priceReviewPending && (
        <Alert tone="warning">
          <span className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" data-testid="price-review">
            <span>
              <strong className="font-semibold">{tk('priceReviewBadge')}:</strong> {tk('priceReviewText')}
            </span>
            {manage && (
              <Button size="sm" variant="secondary" className="shrink-0" loading={busy} onClick={dismissReview}>
                {tk('priceReviewDismiss')}
              </Button>
            )}
          </span>
        </Alert>
      )}
      {missingIdentity > 0 && <Alert tone="warning">{t('identityMissing', { count: missingIdentity })}</Alert>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Card>
          <CardHeader
            icon={<ArrowUpDown />}
            title={t('elevators', { count: current.length })}
            description={t('monthlyTotal', { total: f.money(x.monthlyTotal) })}
            actions={
              manage &&
              open && (
                <Button size="sm" variant="secondary" onClick={() => setDialog('add')}>
                  <Plus className="size-4" aria-hidden />
                  {t('addElevator')}
                </Button>
              )
            }
          />
          {x.elevators.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted">{t('noElevators')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {x.elevators.map((e) => (
                <li key={e.id} className={cn(e.removedOn && 'bg-canvas/50')}>
                  <div className="flex items-center gap-3 px-5 py-3">
                    <span className="min-w-0 flex-1">
                      <Link href={`/elevators/${e.elevator.id}`} className="block truncate font-medium hover:underline">
                        {e.elevator.name}
                      </Link>
                      <span className="block truncate text-xs text-muted">
                        <span className="font-mono">{e.elevator.code}</span> · {e.elevator.building.name}
                      </span>
                      {e.removedOn && <Badge className="mt-1">{t('removedOn', { date: day(e.removedOn) })}</Badge>}
                      {e.elevator.archivedAt && <Badge className="mt-1 ms-1">{tc('archived')}</Badge>}
                    </span>
                    <span className="shrink-0 text-end">
                      <span className="block font-medium tabular-nums">{e.currentPrice ? f.money(e.currentPrice, e.currency) : <span className="text-warning">{t('noPrice')}</span>}</span>
                      <button type="button" onClick={() => setOpenRow(openRow === e.id ? null : e.id)} aria-expanded={openRow === e.id} className="inline-flex min-h-8 items-center gap-1 text-xs text-brand">
                        {t('history', { count: e.prices.length })}
                        <ChevronDown className={cn('size-3.5 transition-transform', openRow === e.id && 'rotate-180')} aria-hidden />
                      </button>
                    </span>
                    {manage && open && !e.removedOn && (
                      <Button variant="ghost" size="sm" className="h-10" aria-label={t('removeElevator', { name: e.elevator.name })} onClick={() => setRemoveRow(e)}>
                        <X className="size-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                  {openRow === e.id && (
                    <ol className="mx-5 mb-3 divide-y divide-line rounded-lg border border-line text-sm">
                      {[...e.prices].reverse().map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span>
                            {t('validFrom', { date: day(p.validFrom) })}
                            <span className="block text-xs text-muted">
                              {reasonText(p.reason)}
                              {p.quoteId && (
                                <Link href={`/quotes/${p.quoteId}`} className="ms-1 text-brand hover:underline">
                                  {t('quoteLink')}
                                </Link>
                              )}
                            </span>
                          </span>
                          <span className="font-medium tabular-nums">{f.money(p.monthlyPrice, p.currency)}</span>
                        </li>
                      ))}
                      {e.prices.length === 0 && <li className="px-3 py-2 text-muted">{t('noPrice')}</li>}
                    </ol>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="flex flex-col gap-6">
          <RecordTasksCard refType="CONTRACT" refId={x.id} label={x.number} />
          <Card>
            <CardHeader
              icon={<Info />}
              title={t('info')}
              actions={
                manage &&
                x.status === 'DRAFT' && (
                  <Button size="sm" variant="ghost" onClick={() => setDialog('edit')}>
                    <Pencil className="size-4" aria-hidden />
                    {tc('edit')}
                  </Button>
                )
              }
            />
            <dl className="flex flex-col gap-2.5 p-5 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('start')}</dt>
                <dd>{day(x.startDate)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('end')}</dt>
                <dd className={cn(x.daysToEnd !== null && x.daysToEnd <= 30 && 'font-medium text-warning')}>
                  {day(x.endDate)}
                  {x.daysToEnd !== null && x.daysToEnd >= 0 && <span className="block text-end text-xs text-muted">{t('daysToEnd', { days: x.daysToEnd })}</span>}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('autoRenew')}</dt>
                <dd>{x.autoRenew ? tc('yes') : tc('no')}</dd>
              </div>
              {x.paymentNote && (
                <div>
                  <dt className="text-muted">{t('paymentNote')}</dt>
                  <dd>{x.paymentNote}</dd>
                </div>
              )}
              {x.terms && (
                <div>
                  <dt className="text-muted">{t('terms')}</dt>
                  <dd className="whitespace-pre-wrap">{x.terms}</dd>
                </div>
              )}
            </dl>
          </Card>
          <Card>
            <CardHeader icon={<FileText />} title={t('quotes')} />
            {x.quotes.length ? (
              <ul className="divide-y divide-line">
                {x.quotes.map((q) => (
                  <li key={q.id}>
                    <Link href={`/quotes/${q.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60">
                      <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono font-medium">{q.revision ? `${q.number} / Rev.${q.revision}` : q.number}</span>
                        <span className="block text-xs text-muted">{q.renewalPeriodStart ? t('renewalFrom', { date: day(q.renewalPeriodStart) }) : tq(q.type)}</span>
                      </span>
                      <QuoteStatusBadge status={q.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-4 text-sm text-muted">{t('noQuotes')}</p>
            )}
          </Card>
        </div>
      </div>

      {dialog === 'renew' && <RenewDialog id={id} onClose={() => setDialog(null)} />}
      {dialog === 'prices' && <PriceDialog contract={x} onClose={() => setDialog(null)} onDone={set} />}
      {dialog === 'add' && <AddElevatorDialog contract={x} onClose={() => setDialog(null)} onDone={set} />}
      {dialog === 'edit' && <EditDialog contract={x} onClose={() => setDialog(null)} onDone={set} />}
      <SimpleDialog
        open={!!removeRow}
        onOpenChange={(o) => !o && setRemoveRow(null)}
        title={t('removeTitle', { name: removeRow?.elevator.name ?? '' })}
        description={t('removeText')}
        label={t('removeDate')}
        kind="date"
        danger
        confirmLabel={t('removeConfirm')}
        onSubmit={async (v) => {
          set(await post<ContractDetail>(`/contracts/${id}/elevators/${removeRow!.id}/remove`, { date: v }));
          toast.success(t('removed'));
        }}
      />
      <TerminateDialog
        open={dialog === 'terminate'}
        onClose={() => setDialog(null)}
        onDone={(n, ids) => {
          set(n);
          toast.success(t('terminatedToast'));
          if (ids.length && can('elevator.archive')) {
            setSuggest(ids);
            setDialog('archive');
          } else setDialog(null);
        }}
        id={id}
      />
      {dialog === 'archive' && <ArchiveSuggestDialog contract={x} ids={suggest} onClose={() => setDialog(null)} />}
    </div>
  );
}

function TerminateDialog({ id, open, onClose, onDone }: { id: string; open: boolean; onClose: () => void; onDone: (c: ContractDetail, suggest: string[]) => void }) {
  const t = useTranslations('contracts.detail');
  const errorText = useErrorText();
  const [date, setDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('terminateTitle')}
      description={t('terminateText')}
      confirmLabel={t('terminateConfirm')}
      danger
      busy={busy}
      confirmDisabled={reason.trim().length < 3 || !date}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          const r = await post<ContractDetail & { suggestArchiveElevatorIds: string[] }>(`/contracts/${id}/terminate`, { date, reason: reason.trim() });
          onDone(r, r.suggestArchiveElevatorIds);
        } catch (e) {
          setError(errorText(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-4">
        <Field label={t('terminateDate')} hint={t('terminateDateHint')}>
          {(fid, d) => <Input id={fid} aria-describedby={d} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label={t('terminateReason')}>{(fid) => <Textarea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </ConfirmDialog>
  );
}

/** Fesihten sonra: asansörleri arşive alma önerisi (otomatik arşivlenmez, ofis onaylar). */
function ArchiveSuggestDialog({ contract, ids, onClose }: { contract: ContractDetail; ids: string[]; onClose: () => void }) {
  const t = useTranslations('contracts.detail');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const rows = contract.elevators.filter((e) => ids.includes(e.elevator.id));
  const [chosen, setChosen] = useState<string[]>(ids);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('archiveTitle')}
      description={t('archiveText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('archiveSkip')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!chosen.length}
            onClick={async () => {
              setBusy(true);
              try {
                for (const eid of chosen) await post(`/elevators/${eid}/archive`);
                toast.success(t('archivedToast', { count: chosen.length }));
                void qc.invalidateQueries({ queryKey: ['elevators'] });
                void qc.invalidateQueries({ queryKey: ['contract', contract.id] });
                onClose();
              } catch (e) {
                toast.error(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Archive className="size-4" aria-hidden />
            {t('archiveConfirm', { count: chosen.length })}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-1">
        {rows.map((e) => (
          <li key={e.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <Checkbox checked={chosen.includes(e.elevator.id)} onChange={() => setChosen((c) => (c.includes(e.elevator.id) ? c.filter((x) => x !== e.elevator.id) : [...c, e.elevator.id]))} />
              <span className="text-sm">
                {e.elevator.name} <span className="font-mono text-xs text-muted">{e.elevator.code}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Fiyat değişikliği: "şu tarihten itibaren" yeni aylık ücret (asansör başına veya hepsine yüzde). Eski fiyat korunur. */
function PriceDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: (c: ContractDetail) => void }) {
  const t = useTranslations('contracts.prices');
  const tc = useTranslations('common');
  const f = useQuoteFormat();
  const errorText = useErrorText();
  const rows = contract.elevators.filter((e) => !e.removedOn);
  const [validFrom, setValidFrom] = useState(todayIso());
  const [mode, setMode] = useState<'each' | 'percent'>('each');
  const [percent, setPercent] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pct = normDecimal(percent);
  const next = (r: ContractElevatorRow) => (mode === 'percent' ? (pct && r.currentPrice ? increaseByPercent(r.currentPrice, pct) : null) : normDecimal(values[r.id] ?? ''));
  const prices = rows.map((r) => ({ contractElevatorId: r.id, monthlyPrice: next(r) })).filter((p): p is { contractElevatorId: string; monthlyPrice: string } => p.monthlyPrice !== null);
  const bad = mode === 'each' && rows.some((r) => (values[r.id] ?? '') !== '' && normDecimal(values[r.id]!) === null);
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      description={t('description')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!prices.length || bad || !validFrom}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onDone(await post<ContractDetail>(`/contracts/${contract.id}/prices`, { validFrom, prices }));
                toast.success(t('saved'));
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('save', { count: prices.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('validFrom')}>{(id) => <Input id={id} type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}</Field>
        <div role="radiogroup" aria-label={t('mode')} className="grid grid-cols-2 gap-2">
          {(['each', 'percent'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={cn('min-h-11 rounded-lg border px-3 text-sm font-medium', mode === m ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted')}
            >
              {t(`mode_${m}`)}
            </button>
          ))}
        </div>
        {mode === 'percent' && (
          <Field label={t('percent')}>{(id) => <Input id={id} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="25" dir="ltr" className="text-end" />}</Field>
        )}
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 text-sm">
                <span className="block truncate font-medium">{r.elevator.name}</span>
                <span className="block text-xs text-muted">{t('current', { price: f.money(r.currentPrice) })}</span>
              </span>
              {mode === 'each' ? (
                <Input
                  aria-label={t('newPriceOf', { name: r.elevator.name })}
                  inputMode="decimal"
                  value={values[r.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [r.id]: e.target.value }))}
                  aria-invalid={(values[r.id] ?? '') !== '' && normDecimal(values[r.id]!) === null}
                  placeholder={t('newPrice')}
                  className="h-11 w-32! text-end tabular-nums"
                  dir="ltr"
                />
              ) : (
                <span className="font-medium tabular-nums">{f.money(next(r))}</span>
              )}
            </li>
          ))}
        </ul>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

function AddElevatorDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: (c: ContractDetail) => void }) {
  const t = useTranslations('contracts.add');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const elevators = useQuery({ queryKey: ['elevators', 'of', contract.customer.id, 'contract'], queryFn: () => api<Page<Elevator>>(`/elevators?customerId=${contract.customer.id}&limit=200`) });
  const taken = new Set(contract.elevators.filter((e) => !e.removedOn).map((e) => e.elevator.id));
  const options = (elevators.data?.items ?? []).filter((e) => !taken.has(e.id));
  const [elevatorId, setElevatorId] = useState('');
  const [price, setPrice] = useState('');
  const [validFrom, setValidFrom] = useState(contract.status === 'ACTIVE' ? todayIso() : contract.startDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!elevatorId || normDecimal(price) === null}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onDone(await post<ContractDetail>(`/contracts/${contract.id}/elevators`, { elevatorId, monthlyPrice: normDecimal(price), validFrom }));
                toast.success(t('saved'));
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('elevator')}>
          {(id) => (
            <Select id={id} value={elevatorId} onChange={(e) => setElevatorId(e.target.value)}>
              <option value="">{options.length ? t('choose') : t('none')}</option>
              {options.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} ({e.code}) · {e.building.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('price')}>{(id) => <Input id={id} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} dir="ltr" className="text-end" />}</Field>
        <Field label={t('validFrom')}>{(id) => <Input id={id} type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}</Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

function EditDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: (c: ContractDetail) => void }) {
  const t = useTranslations('contracts.form');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [start, setStart] = useState(contract.startDate);
  const [end, setEnd] = useState(contract.endDate);
  const [autoRenew, setAutoRenew] = useState(contract.autoRenew);
  const [paymentNote, setPaymentNote] = useState(contract.paymentNote);
  const [terms, setTerms] = useState(contract.terms);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      size="md"
      onOpenChange={(o) => !o && onClose()}
      title={t('editTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onDone(await patch<ContractDetail>(`/contracts/${contract.id}`, { version: contract.version, startDate: start, endDate: end, autoRenew, paymentNote: paymentNote.trim(), terms: terms.trim() }));
                toast.success(tc('saved'));
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('startDate')}>{(id) => <Input id={id} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
        <Field label={t('endDate')}>{(id) => <Input id={id} type="date" value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        <div className="sm:col-span-2">
          <Checkbox label={t('autoRenew')} checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} />
        </div>
        <Field label={t('paymentNote')} className="sm:col-span-2">
          {(id) => <Input id={id} value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} />}
        </Field>
        <Field label={t('terms')} className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} />}
        </Field>
        {error && (
          <div className="sm:col-span-2">
            <Alert>{error}</Alert>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Ar-Ge tur 8: tek sözleşmeden yüzdeli yenileme teklifi (listedeki toplu yenilemeyle aynı uç); hazırlanınca teklife gider. */
function RenewDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('contracts.detail');
  const tr = useTranslations('contracts.renewal');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const router = useRouter();
  const [percent, setPercent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<RenewalResult>('/contracts/renewal-quotes', { contractIds: [id], increasePercent: normDecimal(percent) ?? '0' });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['contracts'] });
      void qc.invalidateQueries({ queryKey: ['contract', id] });
      const made = r.created[0];
      const skip = r.skipped[0];
      if (made) {
        toast.success(t('renewDone', { number: made.number }));
        router.push(`/quotes/${made.quoteId}`);
      } else if (skip?.quoteId) {
        toast(t('renewExists'));
        router.push(`/quotes/${skip.quoteId}`);
      } else setError(skip && tr.has(`skip.${skip.reason}`) ? tr(`skip.${skip.reason}`) : (skip?.reason ?? ''));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('renewTitle')}
      description={t('renewText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={normDecimal(percent) === null} onClick={submit}>
            {t('renewCreate')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={tr('percent')} hint={tr('percentHint')}>
          {(fid, d) => <Input id={fid} aria-describedby={d} inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="25" dir="ltr" className="text-end" />}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}
