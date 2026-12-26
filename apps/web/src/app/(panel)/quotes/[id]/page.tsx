'use client';
import { RedLabelBadge } from '@/components/inspections/badges';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarPlus, ClipboardCheck, Copy, PackageCheck, Truck, UserRoundCheck, FileSignature, FileText, Gavel, GitBranch, History, Paperclip, Share2, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, use, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ProspectBadge, QuoteStatusBadge } from '@/components/quotes/badges';
import { DecisionDialog, ShareDialog, SimpleDialog } from '@/components/quotes/quote-dialogs';
import { QuoteLinesCard, QuoteTotals } from '@/components/quotes/quote-view';
import { WorkItemsView } from '@/components/quotes/work-items';
import { ConvertDialog, DeliverDialog, ScheduleFaultDialog } from '@/components/quotes/next-step';
import { OpenFromQuoteDialog } from '@/components/work-orders/open-dialogs';
import { StarButton } from '@/components/important';
import { BackLink } from '@/components/registry/back-link';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { RecordTasksCard } from '@/components/tasks/record-tasks-card';
import { Button, DangerActions } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { EmailSendButton } from '@/components/messages/email-send';
import { Alert, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { useDay, type QuoteDetail } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { PdfButton } from '@/components/pdf-actions';
import { MediaLink } from '@/components/ui/media-viewer';
import { RecordHeader } from '@/components/ui/record-header';

/** Düzenleyici yalnız taslakta görünür; gönderilmiş teklifi açan onu indirmez (hiz-erisilebilirlik-06). */
const QuoteEditor = dynamic(() => import('@/components/quotes/quote-editor').then((m) => m.QuoteEditor), { loading: () => <Skeleton className="h-96" /> });

type DialogKind = 'share' | 'extend' | 'decision' | 'cancel' | 'copy' | 'convert' | 'workOrder' | 'schedule' | 'deliver' | null;

function Step({ label, time, extra, done }: { label: string; time: string | null; extra?: string | null; done?: boolean }) {
  const d = useDate();
  return (
    <li className="relative flex gap-3 pb-4 ps-5 last:pb-0">
      <span className={cn('absolute start-0 top-1.5 size-2.5 rounded-full', done ?? time ? 'bg-brand' : 'bg-line')} aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-sm text-muted">
          {time ? d.dateTime(time) : '—'}
          {extra ? ` · ${extra}` : ''}
        </span>
      </span>
    </li>
  );
}

function QuoteDetailView({ id }: { id: string }) {
  const t = useTranslations('quotes.detail');
  const tt = useTranslations('quotes.type');
  const tch = useTranslations('quotes.channel');
  const tn = useTranslations('quotes.nextStep');
  const tfs = useTranslations('faults.status');
  const tsrc = useTranslations('quotes.decisionSource');
  const trole = useTranslations('quotes.decisionByRole');
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const errorText = useErrorText();
  const d = useDate();
  const day = useDay();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [justSent, setJustSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = ['quote', id];
  const q = useQuery({ queryKey: key, queryFn: () => api<QuoteDetail>(`/quotes/${id}`) });

  // Gönderimden hemen sonra paylaşım penceresi açılır.
  useEffect(() => {
    if (params.get('sent') === '1' && q.data?.status === 'SENT') {
      setJustSent(true);
      setDialog('share');
      router.replace(`/quotes/${id}`, { scroll: false });
    }
  }, [params, q.data?.status, id, router]);

  // Listedeki basılı tutma menüsünden (Cenk 22.12) "Paylaş" / "Müşteri kararını işle" ile gelince ilgili pencere açılır.
  useEffect(() => {
    const want = params.get('open');
    const st = q.data?.status;
    if (!st || (want !== 'share' && want !== 'decision' && want !== 'schedule')) return;
    // 24.12.2026: Aktif şantiyeler "Tamirat / Parça" sekmesinden "İşi planla" → "İşi teknisyene ver" penceresi.
    if (want === 'schedule') {
      if (st === 'APPROVED' && can('fault.open')) setDialog('schedule');
    } else if (want === 'share' ? st === 'SENT' : (st === 'SENT' || st === 'EXPIRED') && can('quote.record_decision')) setDialog(want);
    router.replace(`/quotes/${id}`, { scroll: false });
  }, [params, q.data?.status, id, router, can]);

  // Hesap > Faturalanacaklar'dan "Teslim et" ile gelince teslim penceresi açılır.
  useEffect(() => {
    if (params.get('deliver') === '1' && q.data?.status === 'APPROVED') {
      setDialog('deliver');
      router.replace(`/quotes/${id}`, { scroll: false });
    }
  }, [params, q.data?.status, id, router]);

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/quotes" className="text-brand hover:underline">{t('back')}</Link>} />;
  const x = q.data as QuoteDetail & DeletedFields;
  const deleted = Boolean(x.deletedAt);
  const withCost = can('quote.view_cost');
  const editable = x.status === 'DRAFT' && can('quote.create') && !deleted;
  const set = (next: QuoteDetail) => {
    qc.setQueryData(['quote', next.id], next);
    void qc.invalidateQueries({ queryKey: ['quotes'] });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const revise = () =>
    run(async () => {
      const r = await post<QuoteDetail>(`/quotes/${id}/revise`);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: key });
      toast.success(t('revised', { number: r.displayNumber }));
      router.push(`/quotes/${r.id}`);
    });

  // Ar-Ge tur 7: her tekliften yeni taslak (yeni numara sunucuda); kopyanın düzenleme sayfası açılır.
  const canCopy = can('quote.create') && !deleted;
  const copyQuote = () =>
    run(async () => {
      const r = await post<QuoteDetail>(`/quotes/${id}/copy`);
      qc.setQueryData(['quote', r.id], r);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      setDialog(null);
      toast.success(t('copied', { number: r.displayNumber }));
      router.push(`/quotes/${r.id}`);
    });

  const canDecide = (x.status === 'SENT' || x.status === 'EXPIRED') && can('quote.record_decision') && !deleted;
  const canExtend = (x.status === 'SENT' || x.status === 'EXPIRED') && can('quote.send') && !deleted;
  const canRevise = ['SENT', 'REJECTED', 'EXPIRED'].includes(x.status) && can('quote.create') && !deleted;
  const canCancel = !['CONVERTED', 'CANCELLED', 'SUPERSEDED'].includes(x.status) && can('quote.create') && !deleted;
  const canDelete = !['CONVERTED', 'SUPERSEDED'].includes(x.status) && can('quote.create');
  const canConvert = x.status === 'APPROVED' && x.type === 'MAINTENANCE' && can('contract.manage') && !deleted;
  const workType = x.type === 'REVISION' || x.type === 'INSTALLATION';
  const canOpenWorkOrder = x.status === 'APPROVED' && workType && !x.workOrder && can('workorder.manage') && !deleted;
  const renewal = !!(x.contract && x.renewalPeriodStart);
  // Ar-Ge 19.12.2026: onaylı tamirat/parça teklifinin sıradaki adımı (arıza kaydı açıp teknisyene verme).
  const repairType = x.type === 'REPAIR' || x.type === 'PARTS';
  const canSchedule = x.status === 'APPROVED' && repairType && !x.fault && !x.workOrder && x.customer.status === 'ACTIVE' && can('fault.open') && !deleted;
  // Cenk 19.12.2026: depodan müşteriye parça satışı yedek parça teklifiyle; teslimde stoktan düşer, cariye borç yazılır.
  const canDeliver = x.status === 'APPROVED' && x.type === 'PARTS' && !x.fault && !x.workOrder && x.customer.status === 'ACTIVE' && can('stock.move') && can('account.manage') && !deleted;
  const delivered = x.status === 'CONVERTED' && x.type === 'PARTS' && !x.fault;
  const canOrder = canDeliver && can('quote.create');
  const markOrdered = (ordered: boolean) =>
    run(async () => {
      set(await post<QuoteDetail>(`/quotes/${id}/ordered`, { ordered, version: x.version }));
      toast.success(ordered ? tn('orderedSaved') : tn('orderedUndone'));
    });
  // Aday müşteriye asansörsüz gönderilmiş bakım teklifi: dönüştürmeden önce asansör kayıtları açılmalı.
  const freeMaintenanceLines = x.type === 'MAINTENANCE' && !renewal && x.lines.some((l) => !l.elevator);
  const elevatorNames = x.elevators.map((e) => `${e.name} (${e.code})`).join(', ');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <RecordHeader
          back={<BackLink href="/quotes">{t('back')}</BackLink>}
          icon={<FileText />}
          title={
            <>
              <span className="font-mono">{x.displayNumber}</span>
              <QuoteStatusBadge status={x.status} />
              {!deleted && <StarButton kind="quote" id={x.id} status={x.status} />}
            </>
          }
          actions={
            <>
              {!deleted && <div className="flex flex-wrap gap-2">
              {x.status === 'SENT' && (
                <Button variant="secondary" onClick={() => setDialog('share')}>
                  <Share2 className="size-4" aria-hidden />
                  {t('share')}
                </Button>
              )}
              {!['DRAFT', 'CANCELLED', 'SUPERSEDED'].includes(x.status) && can('quote.send') && (
                <EmailSendButton path={`/quotes/${id}/email`} title={t('email.title', { number: x.displayNumber })} description={t('email.text')} />
              )}
              {canCopy && (
                <Button variant="secondary" onClick={() => setDialog('copy')}>
                  <Copy className="size-4" aria-hidden />
                  {t('copy')}
                </Button>
              )}
              <PdfButton url={`/api/v1/quotes/${id}/pdf`} filename={`${x.displayNumber}.pdf`} label={x.status === 'DRAFT' ? t('pdfPreview') : t('pdf')} />
              {canCancel && (
                <DangerActions>
                  <Button variant="dangerOutline" onClick={() => setDialog('cancel')}>
                    <Ban className="size-4" aria-hidden />
                    {t('cancel')}
                  </Button>
                </DangerActions>
              )}
              {canDelete && <DeleteButton path={`/quotes/${id}`} listHref="/quotes" draft={x.status === 'DRAFT' && x.revision === 0 && !x.fault && !x.workOrder} />}
              </div>}
            </>
          }
        >
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span>{tt(x.type)}</span>·
            <Link href={`/customers/${x.customer.id}`} className="text-brand hover:underline">
              {x.customer.name}
            </Link>
            <ProspectBadge status={x.customer.status} />
            {x.building && (
              <>
                ·
                <Link href={`/buildings/${x.building.id}`} className="hover:underline">
                  {x.building.name}
                </Link>
              </>
            )}
            {x.fault && (
              <>
                ·
                <Link href={`/faults/${x.fault.id}`} className="inline-flex items-center gap-1 text-brand hover:underline">
                  <TriangleAlert className="size-3.5" aria-hidden />
                  {t('fromFault', { number: x.fault.number })}
                </Link>
              </>
            )}
          </p>
          {x.title && <p className="mt-1 text-sm">{x.title}</p>}
        </RecordHeader>
        {x.revisions.length > 1 && (
          <nav aria-label={t('revisions')} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <GitBranch className="size-4 text-muted" aria-hidden />
            {x.revisions.map((r) => (
              <Link
                key={r.id}
                href={`/quotes/${r.id}`}
                aria-current={r.id === id ? 'page' : undefined}
                className={cn('inline-flex h-8 items-center rounded-full border px-3', r.id === id ? 'border-brand bg-brand-soft font-medium text-brand-strong' : 'border-line text-muted hover:text-ink')}
              >
                {r.revision === 0 ? t('original') : `Rev.${r.revision}`}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <DeletedBanner record={x} path={`/quotes/${id}`} canRestore={can('quote.create')} />
      <LinkedRecordsBand type="quote" id={x.id} listHref="/quotes" />
      {x.status === 'SUPERSEDED' && (
        <Alert tone="warning">
          {t('superseded')}{' '}
          <Link href={`/quotes/${x.revisions[x.revisions.length - 1]!.id}`} className="font-medium underline">
            {t('goLatest')}
          </Link>
        </Alert>
      )}
      {x.redLabel && x.status !== 'CANCELLED' && x.status !== 'SUPERSEDED' && (
        <Alert tone="warning">
          <span className="flex flex-wrap items-center gap-2">
            <RedLabelBadge redLabel={x.redLabel} />
            {x.redLabel.fixDeadline && <span>{t('redLabelDeadline', { date: day(x.redLabel.fixDeadline) })}</span>}
          </span>
        </Alert>
      )}
      {x.warrantyWarning && x.status !== 'CANCELLED' && (
        <Alert tone="warning">
          <span data-testid="quote-warranty">
            {t('warrantyWarning', {
              elevators: x.elevators
                .filter((e) => e.warranty?.active)
                .map((e) => e.code)
                .join(', '),
            })}
          </span>
        </Alert>
      )}
      {x.status === 'CANCELLED' && <Alert tone="warning">{t('cancelled', { reason: x.cancelReason ?? '' })}</Alert>}
      {renewal && <Alert tone="brand">{t('renewalInfo', { number: x.contract!.number, date: day(x.renewalPeriodStart) })}</Alert>}

      {editable ? (
        <QuoteEditor key={`${x.id}-${x.version}`} initial={x} />
      ) : (
        <>
          {/* Sıradaki iş: duruma göre öne çıkan işlemler */}
          {(canDecide || canExtend || canRevise || canConvert || canOpenWorkOrder || x.status === 'APPROVED') && (
            <Card className="p-4 sm:p-5">
              <div className="flex flex-col gap-3">
                {x.status === 'SENT' && x.daysLeft !== null && <p className="text-sm">{x.daysLeft >= 0 ? t('validLeft', { days: x.daysLeft, date: day(x.validUntil) }) : t('expiredOn', { date: day(x.validUntil) })}</p>}
                {x.status === 'EXPIRED' && <p className="text-sm text-warning">{t('expiredOn', { date: day(x.validUntil) })}</p>}
                {x.status === 'APPROVED' && x.customer.status === 'PROSPECT' && (
                  <Alert tone="warning">
                    {t('prospectApproved')}{' '}
                    <Link href={`/customers/${x.customer.id}`} className="font-medium underline">
                      {t('openCustomer')}
                    </Link>
                  </Alert>
                )}
                {x.status === 'APPROVED' && (x.type === 'REVISION' || x.type === 'INSTALLATION') && <p className="text-sm text-muted">{t('workOrderLater')}</p>}
                {x.status === 'APPROVED' && x.type === 'MAINTENANCE' && freeMaintenanceLines && (
                  <Alert tone="warning">
                    {x.lines.some((l) => l.elevator) ? tn('freeLinesSome') : tn('freeLinesAll')}{' '}
                    <Link href={`/customers/${x.customer.id}`} className="font-medium underline">
                      {tn('openElevators')}
                    </Link>
                  </Alert>
                )}
                {x.status === 'APPROVED' && repairType && !x.workOrder && (
                  x.fault ? (
                    <Alert tone="brand">
                      {tn('faultLinked', { number: x.fault.number, status: tfs(x.fault.status), name: x.fault.assignee ? fullName(x.fault.assignee) : tn('noAssignee') })}{' '}
                      <Link href={`/faults/${x.fault.id}`} className="font-medium underline">
                        {tn('openFault')}
                      </Link>
                    </Alert>
                  ) : (
                    // Aday caride "önce müşteriye dönüştürün" uyarısı yukarıda zaten görünür.
                    x.customer.status === 'ACTIVE' &&
                    (x.type === 'PARTS' && x.orderedAt ? (
                      <Alert tone="brand">
                        {tn('orderedOn', { date: d.date(x.orderedAt) })}{' '}
                        {canOrder && (
                          <button type="button" className="font-medium underline" disabled={busy} onClick={() => markOrdered(false)}>
                            {tn('orderedUndo')}
                          </button>
                        )}
                      </Alert>
                    ) : (
                      <p className="text-sm text-muted">{x.type === 'PARTS' ? tn('partsNext') : tn('repairNext')}</p>
                    ))
                  )
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {canDecide && (
                    <Button size="touch" onClick={() => setDialog('decision')}>
                      <ClipboardCheck className="size-4" aria-hidden />
                      {t('recordDecision')}
                    </Button>
                  )}
                  {canOpenWorkOrder && (
                    <Button size="touch" onClick={() => setDialog('workOrder')}>
                      <ClipboardCheck className="size-4" aria-hidden />
                      {t('openWorkOrder')}
                    </Button>
                  )}
                  {canDeliver && (
                    <Button size="touch" onClick={() => setDialog('deliver')}>
                      <PackageCheck className="size-4" aria-hidden />
                      {tn('deliver')}
                    </Button>
                  )}
                  {canOrder && !x.orderedAt && (
                    <Button variant="secondary" size="touch" loading={busy} onClick={() => markOrdered(true)}>
                      <Truck className="size-4" aria-hidden />
                      {tn('ordered')}
                    </Button>
                  )}
                  {canSchedule && (
                    <Button variant={canDeliver ? 'secondary' : undefined} size="touch" onClick={() => setDialog('schedule')}>
                      <UserRoundCheck className="size-4" aria-hidden />
                      {tn('schedule')}
                    </Button>
                  )}
                  {canConvert && (
                    <Button size="touch" onClick={() => setDialog('convert')}>
                      <FileSignature className="size-4" aria-hidden />
                      {renewal ? t('applyRenewal') : t('convert')}
                    </Button>
                  )}
                  {canExtend && (
                    <Button variant="secondary" size="touch" onClick={() => setDialog('extend')}>
                      <CalendarPlus className="size-4" aria-hidden />
                      {t('extend')}
                    </Button>
                  )}
                  {canRevise && (
                    <Button variant="secondary" size="touch" loading={busy} onClick={revise}>
                      <GitBranch className="size-4" aria-hidden />
                      {t('revise')}
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          )}
          {x.workOrder && (
            <Alert tone="brand">
              {t('extraOf')}{' '}
              <Link href={`/work-orders/${x.workOrder.id}`} className="font-medium underline">
                {x.workOrder.number}
              </Link>
            </Alert>
          )}
          {x.sourceOfWorkOrder && (
            <Alert tone="success">
              {t('workOrderOpened')}{' '}
              <Link href={`/work-orders/${x.sourceOfWorkOrder.id}`} className="font-medium underline">
                {x.sourceOfWorkOrder.number}
              </Link>
            </Alert>
          )}
          {delivered && <Alert tone="success">{tn('delivered', { date: x.convertedAt ? d.date(x.convertedAt) : '—' })}</Alert>}
          {x.status === 'CONVERTED' && x.contract && (
            <Alert tone="success">
              {t('convertedTo')}{' '}
              <Link href={`/contracts/${x.contract.id}`} className="font-medium underline">
                {x.contract.number}
              </Link>
            </Alert>
          )}

          {/* Tablette (768-1279) toplam kutusu kalemlerin hemen altına iner: kalem tablosu tam genişlik, sayfa yana taşmaz (ekran-tablet-04). */}
          <div className="@container">
          <div className="grid gap-6 xl:@3xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-6 md:max-xl:contents md:max-xl:[&>*]:order-3 md:max-xl:[&>*:first-child]:order-1">
              <QuoteLinesCard lines={x.lines} currency={x.currency} withCost={withCost} />
              <WorkItemsView en81Items={x.en81Items} customerTasks={x.customerTasks} />
              {(x.note || x.terms || elevatorNames) && (
                <Card>
                  <div className="flex flex-col gap-4 p-5 text-sm">
                    {elevatorNames && (
                      <div>
                        <p className="font-medium">{t('elevators')}</p>
                        <p className="text-muted">{elevatorNames}</p>
                      </div>
                    )}
                    {x.note && (
                      <div>
                        <p className="font-medium">{t('note')}</p>
                        <p className="whitespace-pre-wrap text-muted">{x.note}</p>
                      </div>
                    )}
                    {x.terms && (
                      <div>
                        <p className="font-medium">{t('terms')}</p>
                        <p className="whitespace-pre-wrap text-muted">{x.terms}</p>
                      </div>
                    )}
                  </div>
                </Card>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-6 md:max-xl:contents md:max-xl:[&>*]:order-3 md:max-xl:[&>*:first-child]:order-2">
              <Card className="p-5">
                <QuoteTotals totals={x.totals} currency={x.currency} addVat={x.addVat} withCost={withCost} />
              </Card>
              <RecordTasksCard refType="QUOTE" refId={x.id} label={x.number} />
              <Card>
                <CardHeader icon={<History />} title={t('timeline')} />
                <ol className="p-5">
                  <Step label={t('step.created', { name: x.createdBy ? fullName(x.createdBy) : '—' })} time={x.createdAt} />
                  <Step label={t('step.sent')} time={x.sentAt} extra={x.validUntil ? t('until', { date: day(x.validUntil) }) : null} />
                  <Step
                    label={x.decision ? t(`step.${x.status === 'REJECTED' ? 'rejected' : 'approved'}`) : t('step.decision')}
                    time={x.decision?.decidedAt ?? null}
                    extra={x.decision ? [tsrc(x.decision.source), x.decision.channel ? tch(x.decision.channel) : null].filter(Boolean).join(' · ') : null}
                  />
                  {x.status === 'CANCELLED' ? <Step label={t('step.cancelled')} time={x.cancelledAt} /> : (x.type === 'MAINTENANCE' || workType) ? <Step label={workType ? t('step.workOrder') : t('step.converted')} time={x.convertedAt} /> : repairType && x.status === 'CONVERTED' && <Step label={x.type === 'PARTS' && !x.fault ? t('step.delivered') : t('step.workDone')} time={x.convertedAt} />}
                </ol>
              </Card>
              {x.decision && (
                <Card>
                  <CardHeader icon={<Gavel />} title={t('decisionTitle')} />
                  <dl className="flex flex-col gap-2 p-5 text-sm">
                    {x.decision.source === 'OFFICE' && x.decision.byName && (
                      <div>
                        <dt className="text-muted">{t('decisionPerson')}</dt>
                        <dd>
                          {x.decision.byName}
                          {x.decision.byRole ? ` (${trole(x.decision.byRole)})` : ''}
                          {x.decision.phone && (
                            <span className="ms-1.5 text-muted" dir="ltr">
                              · {formatPhone(x.decision.phone)}
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-muted">{x.decision.source === 'OFFICE' ? t('recordedBy') : t('decidedBy')}</dt>
                      <dd>
                        {x.decision.decidedBy ? fullName(x.decision.decidedBy) : '—'} · {d.dateTime(x.decision.decidedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('how')}</dt>
                      <dd>{[tsrc(x.decision.source), x.decision.channel ? tch(x.decision.channel) : null].filter(Boolean).join(' · ')}</dd>
                    </div>
                    {x.decision.note && (
                      <div>
                        <dt className="text-muted">{t('decisionNote')}</dt>
                        <dd className="whitespace-pre-wrap">{x.decision.note}</dd>
                      </div>
                    )}
                    {x.decision.userAgent && (
                      <div>
                        <dt className="text-muted">{t('device')}</dt>
                        <dd className="text-xs break-all text-muted" dir="ltr">
                          {x.decision.userAgent}
                        </dd>
                      </div>
                    )}
                    {x.decision.hasFile && (
                      <MediaLink items={[{ url: `/api/v1/quotes/${id}/decision-file`, label: t('document'), kind: 'file' }]} className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
                        <Paperclip className="size-4" aria-hidden />
                        {t('document')}
                      </MediaLink>
                    )}
                  </dl>
                </Card>
              )}
            </div>
          </div>
          </div>
        </>
      )}

      {canOpenWorkOrder && (
        <OpenFromQuoteDialog
          quote={{ id: x.id, displayNumber: x.displayNumber, type: x.type, title: x.title, customer: x.customer, building: x.building }}
          open={dialog === 'workOrder'}
          onOpenChange={(o) => setDialog(o ? 'workOrder' : null)}
        />
      )}
      {canCopy && (
        <Dialog
          open={dialog === 'copy'}
          onOpenChange={(o) => !busy && setDialog(o ? 'copy' : null)}
          title={t('copyTitle')}
          description={t('copyText', { number: x.displayNumber })}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
                {t('copyCancel')}
              </Button>
              <Button loading={busy} onClick={copyQuote}>
                <Copy className="size-4" aria-hidden />
                {t('copyConfirm')}
              </Button>
            </>
          }
        />
      )}
      <ShareDialog quote={x} open={dialog === 'share'} onOpenChange={(o) => setDialog(o ? 'share' : null)} justSent={justSent} />
      <DecisionDialog
        quote={x}
        open={dialog === 'decision'}
        onOpenChange={(o) => setDialog(o ? 'decision' : null)}
        onDone={(n) => {
          set(n);
          toast.success(n.status !== 'REJECTED' ? t('approvedToast') : t('rejectedToast'));
        }}
      />
      <SimpleDialog
        open={dialog === 'extend'}
        onOpenChange={(o) => setDialog(o ? 'extend' : null)}
        title={t('extend')}
        description={t('extendText')}
        label={t('validityDays')}
        kind="days"
        initial={String(x.validityDays)}
        confirmLabel={t('extendConfirm')}
        onSubmit={async (v) => {
          set(await post<QuoteDetail>(`/quotes/${id}/extend`, { validityDays: Number(v), version: x.version }));
          toast.success(t('extended'));
        }}
      />
      <SimpleDialog
        open={dialog === 'cancel'}
        onOpenChange={(o) => setDialog(o ? 'cancel' : null)}
        title={t('cancelTitle')}
        description={t('cancelText')}
        label={t('cancelReason')}
        kind="reason"
        danger
        confirmLabel={t('cancelConfirm')}
        onSubmit={async (v) => {
          set(await post<QuoteDetail>(`/quotes/${id}/cancel`, { reason: v }));
          toast.success(t('cancelledToast'));
        }}
      />
      {canConvert && (
        <ConvertDialog
          quote={x}
          renewal={renewal}
          open={dialog === 'convert'}
          onOpenChange={(o) => setDialog(o ? 'convert' : null)}
          onDone={(r) => {
            set(r.quote);
            void qc.invalidateQueries({ queryKey: ['contracts'] });
            toast.success(t('converted', { number: r.contract.number }));
            router.push(`/contracts/${r.contract.id}`);
          }}
        />
      )}
      {canDeliver && (
        <DeliverDialog
          quote={x}
          open={dialog === 'deliver'}
          onOpenChange={(o) => setDialog(o ? 'deliver' : null)}
          onDone={(r) => {
            set(r.quote);
            void qc.invalidateQueries({ queryKey: ['account'] });
            void qc.invalidateQueries({ queryKey: ['depot'] });
            toast.success(r.movement ? tn('deliveredToast', { movement: r.movement.number, entry: r.entry?.number ?? '' }) : tn('deliveredToastNoStock', { entry: r.entry?.number ?? '' }));
          }}
        />
      )}
      {canSchedule && (
        <ScheduleFaultDialog
          quote={x}
          open={dialog === 'schedule'}
          onOpenChange={(o) => setDialog(o ? 'schedule' : null)}
          onDone={(n, f) => {
            set(n);
            void qc.invalidateQueries({ queryKey: ['faults'] });
            toast.success(tn('scheduled', { number: f.number }));
          }}
        />
      )}
    </div>
  );
}

export default function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <QuoteDetailView id={id} />
    </Suspense>
  );
}
