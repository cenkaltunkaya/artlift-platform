'use client';
import { useQuery } from '@tanstack/react-query';
import { HandCoins, Plus, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMoney } from '@/components/account/parts';
import { WaitingToSend } from '@/components/offline-hint';
import { LinkButton } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { usePaymentQueue, type MyCash } from '@/lib/account';
import { api } from '@/lib/api';
import { useDay } from '@/lib/quotes';

/** Teknisyen: kendi kasası, teslim edilmemiş tahsilatlar, aldığı tahsilatlar ve çekim bekleyenler. */
export default function MyPaymentsPage() {
  const t = useTranslations('account.field');
  const ta = useTranslations('account');
  const money = useMoney();
  const day = useDay();
  const queue = usePaymentQueue();
  const q = useQuery({ queryKey: ['payments', 'mine'], queryFn: () => api<MyCash>('/payments/mine') });
  const m = q.data;
  return (
    <div className="flex flex-col gap-4 pb-24">
      <PageHeader icon={<HandCoins />} title={t('title')} description={t('description')} />
      {/* 24.12.2026: bekleyen tahsilatlar sayfaların üstündeki ortak şeritte ve Bekleyen işlemler'de görünür (eski bant kalktı). */}
      {queue.length > 0 && (
        <ul data-testid="pending-payments" className="flex flex-col gap-2">
          {queue.map((o) => (
            <li key={o.clientId} className="flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning-soft/50 p-3">
              <span className="font-medium">
                {o.customerName} · {money(o.body.amount)}
              </span>
              <WaitingToSend />
            </li>
          ))}
        </ul>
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
                  <span className="block text-[0.8125rem] text-muted">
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
      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)]">
        <LinkButton href="/field/payments/new" className="h-12 w-full text-base">
          <Plus className="size-5" aria-hidden />
          {t('collect')}
        </LinkButton>
      </div>
    </div>
  );
}
