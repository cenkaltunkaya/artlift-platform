'use client';
import { useQuery } from '@tanstack/react-query';
import { ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ReasonDialog } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { BackLink } from '@/components/registry/back-link';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { ExpenseDecision } from '@/components/staff/expense';
import { ExpenseStatusBadge, InfoRow, useCategoryText } from '@/components/staff/parts';
import { Alert, Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { fileUrl, type Expense } from '@/lib/staff';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';

/** Harcama kaydı: fiş, tutar, ödeme şekli; onaylayan burada onaylar/reddeder. */
export default function ExpenseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('hr.expense');
  const tp = useTranslations('staff.paymentSource');
  const tr = useTranslations('hr.refType');
  const cat = useCategoryText();
  const can = useCan();
  const f = useQuoteFormat();
  const day = useDay();
  const d = useDate();
  const q = useQuery({
    queryKey: ['expenses', id],
    queryFn: () => api<Expense>(`/expenses/${id}`),
    retry: false,
  });
  const office = can('expense.approve');
  const [undo, setUndo] = useState(false);
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const e = q.data as Expense & DeletedFields;
  const deleted = Boolean(e.deletedAt);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={office ? '/staff/expenses' : '/me/expenses'}>
          {office ? t('listTitle') : t('mineTitle')}
        </BackLink>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4">
          <HeaderIcon>
            <ReceiptText />
          </HeaderIcon>
          <h1 className="title-record">
            {cat(e.category)} · <span className="tabular-nums">{f.money(e.amount)}</span>
          </h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono">{e.number}</span>
            {e.user && <span>{fullName(e.user)}</span>}
            <ExpenseStatusBadge status={e.status} />
          </p>
        </div>
      </div>
      <DeletedBanner record={e} path={`/expenses/${e.id}`} canRestore={office} />
      {e.status === 'REJECTED' && (
        <Alert tone="danger">
          {e.decisionNote ? t('rejectedWith', { note: e.decisionNote }) : t('rejectedPlain')}
        </Alert>
      )}
      {e.status === 'APPROVED' &&
        e.ownPart &&
        Number(e.ownPart) > 0 &&
        e.paymentSource === 'COLLECTION_CASH' && (
          <Alert tone="warning">
            {t('overCash', { cash: f.money(e.cashPart), own: f.money(e.ownPart) })}
          </Alert>
        )}
      <Card className="divide-y divide-line px-4">
        <InfoRow label={t('spentOn')}>{day(e.spentOn)}</InfoRow>
        <InfoRow label={t('paymentSource')}>{tp(e.paymentSource)}</InfoRow>
        {e.vatAmount && <InfoRow label={t('vat')}>{f.money(e.vatAmount)}</InfoRow>}
        {e.refType && <InfoRow label={t('ref')}>{tr(e.refType)}</InfoRow>}
        {e.note && <InfoRow label={t('note')}>{e.note}</InfoRow>}
        {e.noReceipt && <InfoRow label={t('noReceipt')}>{e.noReceiptReason}</InfoRow>}
        <InfoRow label={t('createdAt')}>{d.dateTime(e.createdAt)}</InfoRow>
        {e.decidedBy && (
          <InfoRow label={t('decidedBy')}>
            {fullName(e.decidedBy)} · {d.dateTime(e.decidedAt)}
          </InfoRow>
        )}
        {e.status === 'APPROVED' && e.decisionNote && (
          <InfoRow label={t('decisionNote')}>{e.decisionNote}</InfoRow>
        )}
      </Card>
      {e.fileIds.length > 0 && (
        <Card>
          <CardHeader title={t('receipt')} />
          <div className="grid grid-cols-3 gap-2 p-4">
            {e.fileIds.map((fid, i) => (
              <MediaLink key={fid} items={e.fileIds.map((x, k) => ({ url: fileUrl.expense(e.id, x), label: t('photoAlt', { n: k + 1 }) }))} index={i}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" decoding="async"
                  src={thumbUrl(fileUrl.expense(e.id, fid))}
                  alt={t('photoAlt', { n: i + 1 })}
                  className="aspect-square w-full rounded-lg border border-line object-cover"
                />
              </MediaLink>
            ))}
          </div>
        </Card>
      )}
      {office && !deleted && <ExpenseDecision expense={e} onChanged={() => void q.refetch()} />}
      {/* Denetim backend-para-14: yanlış onaylanan harcama gerekçeyle geri alınır (yeniden "onay bekliyor"). */}
      {office && !deleted && e.status === 'APPROVED' && (
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => setUndo(true)}>
            {t('unapprove')}
          </Button>
          <ReasonDialog
            open={undo}
            onOpenChange={setUndo}
            title={t('unapproveTitle', { number: e.number })}
            description={t('unapproveText')}
            confirmLabel={t('unapprove')}
            onSubmit={async (reason) => {
              await post(`/expenses/${e.id}/unapprove`, { reason });
              toast.success(t('unapproved'));
              void q.refetch();
            }}
          />
        </div>
      )}
      {/* "Sil": bekleyen (reddedilerek) veya reddedilmiş harcama; onaylanan harcama silinmez. */}
      {office && !deleted && e.status !== 'APPROVED' && (
        <div className="flex justify-end">
          <DeleteButton path={`/expenses/${e.id}`} listHref="/staff/expenses" />
        </div>
      )}
    </div>
  );
}
