'use client';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarDays,
  ChevronRight,
  Clock,
  FileBadge,
  HandCoins,
  PackageCheck,
  ReceiptText,
  UserRound,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AttendanceCard } from '@/components/staff/parts';
import { Badge, Card, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import type { MyLeave } from '@/lib/staff';

function Tile({
  href,
  icon,
  title,
  text,
  badge,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  text?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <Link href={href} className="group">
      <Card className="flex min-h-18 items-center gap-3 p-4 transition-colors group-hover:border-brand/40">
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand [&>svg]:size-5"
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-semibold">
            {title}
            {badge}
          </span>
          {text && <span className="block text-[13px] text-muted">{text}</span>}
        </span>
        <ChevronRight className="size-5 text-muted rtl:rotate-180" aria-hidden />
      </Card>
    </Link>
  );
}

/** Teknisyenin "Ben" ekranı: günü başlat/bitir ve kişisel işler; her biri tek ekran, büyük dokunma alanı. */
export default function MePage() {
  const t = useTranslations('hr.me');
  const can = useCan();
  const leave = useQuery({
    queryKey: ['leave', 'mine'],
    queryFn: () => api<MyLeave>('/me/leave'),
    enabled: can('leave.request'),
  });
  const assets = useQuery({
    queryKey: ['assets', 'mine'],
    queryFn: () => api<{ pendingSignature: number; open: unknown[] }>('/me/assets'),
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<UserRound />} title={t('title')} description={t('description')} />
      {can('attendance.record') && <AttendanceCard />}
      <div className="grid gap-3 sm:grid-cols-2">
        {can('leave.request') && (
          <Tile
            href="/me/leave"
            icon={<CalendarDays />}
            title={t('leave')}
            text={leave.data ? t('leaveBalance', { days: leave.data.balance }) : undefined}
          />
        )}
        {can('expense.submit') && (
          <Tile
            href="/me/expenses/new"
            icon={<ReceiptText />}
            title={t('expenseNew')}
            text={t('expenseText')}
          />
        )}
        {can('expense.submit') && <Tile href="/me/expenses" icon={<ReceiptText />} title={t('expenses')} />}
        {can('advance.request') && (
          <Tile href="/me/advances" icon={<HandCoins />} title={t('advance')} text={t('advanceText')} />
        )}
        <Tile
          href="/me/assets"
          icon={<PackageCheck />}
          title={t('assets')}
          text={assets.data ? t('assetsCount', { count: assets.data.open.length }) : undefined}
          badge={
            assets.data?.pendingSignature ? (
              <Badge tone="warning">{t('signPending', { count: assets.data.pendingSignature })}</Badge>
            ) : undefined
          }
        />
        <Tile href="/me/documents" icon={<FileBadge />} title={t('documents')} />
        {can('attendance.record') && <Tile href="/me/timesheet" icon={<Clock />} title={t('timesheet')} />}
        {(can('performance.read_own') || can('performance.read')) && (
          <Tile href="/me/performance" icon={<BarChart3 />} title={t('performance')} />
        )}
        <Tile href="/me/account" icon={<Wallet />} title={t('account')} text={t('accountText')} />
      </div>
    </div>
  );
}
