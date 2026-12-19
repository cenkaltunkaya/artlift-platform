'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, HandCoins, Plus, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { useMoney } from '@/components/account/parts';
import { Button, LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { flushPaymentQueue, usePaymentQueue, type MyCash } from '@/lib/account';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay } from '@/lib/quotes';

/** Teknisyen: kendi kasası, teslim edilmemiş tahsilatlar, aldığı tahsilatlar ve çekim bekleyenler. */
export default function MyPaymentsPage() {
  const t = useTranslations('account.field');
  const ta = useTranslations('account');
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const queue = usePaymentQueue();
  const q = useQuery({ queryKey: ['payments', 'mine'], queryFn: () => api<MyCash>('/payments/mine') });

  useEffect(() => {
    const flush = async () => {
      const r = await flushPaymentQueue();
      if (r.sent.length) {
        toast.success(t('queueSent', { count: r.sent.length }));
        void qc.invalidateQueries({ queryKey: ['payments'] });
      }
      for (const f of r.failed) toast.error(`${f.op.customerName}: ${errorText(f.error)}`);
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [t, qc, errorText]);

  const m = q.data;
  return (
    <div className="flex flex-col gap-4 pb-24">
      <PageHeader icon={<HandCoins />} title={t('title')} description={t('description')} />
      {queue.length > 0 && (
        <Alert tone="warning">
          <span className="flex items-center gap-2">
            <CloudUpload className="size-4 shrink-0" aria-hidden />
            {t('queueWaiting', { count: queue.length })}
          </span>
          <ul className="mt-1 text-[13px]">
            {queue.map((o) => (
              <li key={o.clientId}>
                {o.customerName} · {money(o.body.amount)}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {q.isLoading || !m ? (
        <Skeleton className="h-28" />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <StatTile icon={<Wallet />} label={t('myCash')} value={money(m.account.balance)} />
          <StatTile icon={<HandCoins />} tone={m.undelivered.count ? 'warning' : 'success'} label={t('undelivered', { count: m.undelivered.count })} value={money(m.undelivered.total)} />
        </div>
      )}
      <Card>
        <CardHeader title={t('listTitle')} />
        {q.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : !m?.payments.length ? (
          <EmptyState icon={<HandCoins />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {m.payments.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.customer.name}</span>
                  <span className="block text-[13px] text-muted">
                    {p.number} · {day(p.paidOn)} · {ta(`method.${p.method}`)}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    {p.status === 'REVERSED' ? (
                      <Badge tone="danger">{ta('reversedBadge')}</Badge>
                    ) : p.handedOver ? (
                      <Badge tone="success">{t('handedOver')}</Badge>
                    ) : (
                      <Badge tone="warning">{t('notHandedOver')}</Badge>
                    )}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{money(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:ps-68">
        <LinkButton href="/field/payments/new" className="h-12 w-full text-base">
          <Plus className="size-5" aria-hidden />
          {t('collect')}
        </LinkButton>
      </div>
      {queue.length > 0 && (
        <Button variant="ghost" onClick={() => void flushPaymentQueue().then(() => qc.invalidateQueries({ queryKey: ['payments'] }))}>
          {t('retry')}
        </Button>
      )}
    </div>
  );
}
