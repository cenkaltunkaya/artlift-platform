'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileText, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { QuoteStatusBadge } from '@/components/quotes/badges';
import { QuoteLinesCard, QuoteTotals } from '@/components/quotes/quote-view';
import { WorkItemsView } from '@/components/quotes/work-items';
import { BackLink } from '@/components/registry/back-link';
import { Button, buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { useDay, type PortalQuote } from '@/lib/quotes';

/** Bina yöneticisi teklifi inceler, PDF'ini indirir, onaylar veya reddeder (iç maliyet bilgisi hiç gelmez). */
export default function PortalQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('portalQuotes');
  const tch = useTranslations('quotes.channel');
  const tt = useTranslations('quotes.type');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const day = useDay();
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const key = ['portal', 'quote', id];
  const q = useQuery({ queryKey: key, queryFn: () => api<PortalQuote>(`/portal/quotes/${id}`), retry: false });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/portal/quotes" className="text-brand hover:underline">{t('title')}</Link>} />;
  const x = q.data;

  const decide = async () => {
    setBusy(true);
    try {
      const next = confirm === 'approve' ? await post<PortalQuote>(`/portal/quotes/${id}/approve`) : await post<PortalQuote>(`/portal/quotes/${id}/reject`, { reason: reason.trim() });
      qc.setQueryData(key, next);
      void qc.invalidateQueries({ queryKey: ['portal', 'quotes'] });
      toast.success(confirm === 'approve' ? t('approvedToast') : t('rejectedToast'));
      setConfirm(null);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={x.canDecide ? 'flex flex-col gap-6 pb-24' : 'flex flex-col gap-6'}>
      <div>
        <BackLink href="/portal/quotes">{t('title')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{x.title || tt(x.type)}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{x.displayNumber}</span>
          <QuoteStatusBadge status={x.status} />
          <span>{x.building?.name ?? x.customer.name}</span>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`/api/v1/portal/quotes/${id}/pdf`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary' })}>
            <FileText className="size-4" aria-hidden />
            {t('pdf')}
          </a>
        </div>
      </div>

      {x.canDecide && <Alert tone="brand">{t('decideInfo', { date: day(x.validUntil) })}</Alert>}
      {x.decision && (
        <Alert tone={x.status === 'REJECTED' ? 'warning' : 'success'}>
          {x.status === 'REJECTED' ? t('rejectedState', { date: d.dateTime(x.decision.decidedAt) }) : t('approvedState', { date: d.dateTime(x.decision.decidedAt) })}
          {x.decision.decidedBy && ` · ${fullName(x.decision.decidedBy)}`}
          {x.decision.source === 'OFFICE' && x.decision.byName && ` · ${x.decision.byName}${x.decision.channel ? ` (${tch(x.decision.channel)})` : ''}`}
          {x.decision.note && <span className="mt-1 block">{x.decision.note}</span>}
        </Alert>
      )}
      {x.status === 'EXPIRED' && <Alert tone="warning">{t('expired')}</Alert>}

      <QuoteLinesCard lines={x.lines} currency={x.currency} />
      <WorkItemsView en81Items={x.en81Items} customerTasks={x.customerTasks} />
      <Card className="p-5">
        <QuoteTotals totals={x.totals} currency={x.currency} addVat={x.totals.vatBreakdown.some((b) => Number(b.rate) > 0) || Number(x.totals.vat) > 0} />
      </Card>
      {(x.note || x.terms) && (
        <Card>
          <div className="flex flex-col gap-4 p-5 text-sm">
            {x.note && <p className="whitespace-pre-wrap">{x.note}</p>}
            {x.terms && (
              <div>
                <p className="font-medium">{t('terms')}</p>
                <p className="whitespace-pre-wrap text-muted">{x.terms}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {x.canDecide && (
        <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface/95 p-3 backdrop-blur lg:ps-68">
          <div className="mx-auto flex max-w-xl gap-3">
            <Button variant="secondary" className="h-12 flex-1 text-base" onClick={() => setConfirm('reject')}>
              <X className="size-5" aria-hidden />
              {t('reject')}
            </Button>
            <Button className="h-12 flex-1 text-base" onClick={() => setConfirm('approve')}>
              <Check className="size-5" aria-hidden />
              {t('approve')}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'approve' ? t('approveTitle') : t('rejectTitle')}
        description={confirm === 'approve' ? t('approveText', { number: x.displayNumber }) : t('rejectText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {t('back')}
            </Button>
            <Button variant={confirm === 'reject' ? 'danger' : 'primary'} loading={busy} onClick={decide}>
              {confirm === 'approve' ? t('approveConfirm') : t('rejectConfirm')}
            </Button>
          </>
        }
      >
        {confirm === 'reject' && <Field label={t('reason')}>{(fid) => <Textarea id={fid} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />}</Field>}
      </Dialog>
    </div>
  );
}
