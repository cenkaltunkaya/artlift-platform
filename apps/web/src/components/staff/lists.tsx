'use client';
import { ChevronRight, HandCoins, ReceiptText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { fullName } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import type { Advance, Expense } from '@/lib/staff';
import { AdvanceStatusBadge, ExpenseStatusBadge, useCategoryText } from './parts';

/** Harcama satırları (kişi adı yalnızca ofis listesinde). */
export function ExpenseRows({
  items,
  loading,
  showUser,
}: {
  items: Expense[] | undefined;
  loading?: boolean;
  showUser?: boolean;
}) {
  const t = useTranslations('hr.expense');
  const tp = useTranslations('staff.paymentSource');
  const cat = useCategoryText();
  const f = useQuoteFormat();
  const day = useDay();
  if (loading) return <Skeleton className="m-4 h-24" />;
  if (!items?.length) return <EmptyState icon={<ReceiptText />} title={t('empty')} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((e) => (
        <li key={e.id}>
          <Link href={`/expenses/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {showUser && e.user ? `${fullName(e.user)} · ` : ''}
                {cat(e.category)}
              </span>
              <span className="block truncate text-[0.8125rem] text-muted">
                {day(e.spentOn)} · {tp(e.paymentSource)} · <span className="font-mono">{e.number}</span>
                {e.noReceipt ? ` · ${t('noReceipt')}` : ''}
              </span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <span className="font-semibold tabular-nums">{f.money(e.amount)}</span>
              <ExpenseStatusBadge status={e.status} />
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function AdvanceRows({
  items,
  loading,
  showUser,
}: {
  items: Advance[] | undefined;
  loading?: boolean;
  showUser?: boolean;
}) {
  const t = useTranslations('hr.advance');
  const f = useQuoteFormat();
  const day = useDay();
  if (loading) return <Skeleton className="m-4 h-24" />;
  if (!items?.length) return <EmptyState icon={<HandCoins />} title={t('empty')} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.id}>
          <Link href={`/advances/${a.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{showUser && a.user ? fullName(a.user) : a.reason}</span>
              <span className="block truncate text-[0.8125rem] text-muted">
                <span className="font-mono">{a.number}</span> · {day(a.createdAt.slice(0, 10))} ·{' '}
                {a.installments === 1 ? t('once') : t('months', { n: a.installments })}
                {a.outstanding && a.status === 'PAID'
                  ? ` · ${t('outstanding', { amount: f.money(a.outstanding) })}`
                  : ''}
              </span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <span className="font-semibold tabular-nums">{f.money(a.amount)}</span>
              <AdvanceStatusBadge status={a.status} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
