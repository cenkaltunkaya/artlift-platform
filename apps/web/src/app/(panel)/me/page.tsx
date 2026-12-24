'use client';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarDays,
  ClipboardPen,
  Clock,
  FileBadge,
  Hammer,
  HandCoins,
  ListTodo,
  PackageCheck,
  ReceiptText,
  Truck,
  UserRound,
  Wallet,
} from 'lucide-react';
import { FaultIcon, MaintenanceIcon, MyWorkIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import { AttendanceCard, useLeaveDays } from '@/components/staff/parts';
import { FIELD_SHORTCUT_PERMS, isFieldPerson } from '@/components/nav';
import { LinkTile } from '@/components/ui/link-tile';
import { Badge, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import type { MyLeave } from '@/lib/staff';
import { useTaskList } from '@/lib/tasks';

/** Teknisyenin "Ben" ekranı: günü başlat/bitir ve kişisel işler; her biri tek ekran, büyük dokunma alanı. */
export default function MePage() {
  const t = useTranslations('hr.me');
  const ld = useLeaveDays();
  const tt = useTranslations('tasks');
  const tn = useTranslations('nav');
  const can = useCan();
  // Menü sadeleştirme (19.12.2026): yetkilinin menüsünden kalkan saha listeleri buradan açılır (her biri kendi izniyle).
  // Teknisyende bu listeler menüde ve alt çubukta zaten var; bölüm sayfanın sonunda durur. Yetkilide en üstte.
  const fieldPerson = isFieldPerson(can);
  const fieldSection = FIELD_SHORTCUT_PERMS.some((p) => can(p)) ? (
    <section aria-labelledby="me-field" className="flex flex-col gap-3">
      <div>
        <h2 id="me-field" className="text-base font-semibold">{t('fieldTitle')}</h2>
        <p className="text-[0.8125rem] text-muted">{t('fieldText')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {can('fault.claim') && <LinkTile href="/field/faults" icon={<FaultIcon />} title={tn('fieldFaults')} />}
        {can('maintenance.perform') && <LinkTile href="/field" icon={<MaintenanceIcon />} title={tn('field')} />}
        {can('workorder.perform') && <LinkTile href="/field/work-orders" icon={<Hammer />} title={tn('fieldWorkOrders')} />}
        {can('inspection.record') && <LinkTile href="/field/inspections" icon={<ClipboardPen />} title={tn('fieldInspections')} />}
        {can('stock.read_own') && <LinkTile href="/stock/my" icon={<Truck />} title={tn('myStock')} />}
      </div>
    </section>
  ) : null;
  const leave = useQuery({
    queryKey: ['leave', 'mine'],
    queryFn: () => api<MyLeave>('/me/leave'),
    enabled: can('leave.request'),
  });
  // Ar-Ge tur 11: kendisine atanmış açık görevler.
  const tasks = useTaskList({ view: 'mine', status: 'open', limit: 1 }, can('task.read'));
  const assets = useQuery({
    queryKey: ['assets', 'mine'],
    queryFn: () => api<{ pendingSignature: number; open: unknown[] }>('/me/assets'),
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={<MyWorkIcon />} title={t('title')} description={t('description')} />
      {can('attendance.record') && <AttendanceCard />}
      {!fieldPerson && fieldSection}
      <div className="grid gap-3 sm:grid-cols-2">
        {can('task.read') && (
          <LinkTile
            href="/tasks?view=mine"
            icon={<ListTodo />}
            title={tt('myTasks')}
            text={tasks.data ? tt('myTasksCount', { count: tasks.data.counts.open }) : undefined}
            badge={tasks.data?.counts.overdue ? <Badge tone="warning">{tt('myTasksOverdue', { count: tasks.data.counts.overdue })}</Badge> : undefined}
          />
        )}
        {can('leave.request') && (
          <LinkTile
            href="/me/leave"
            icon={<CalendarDays />}
            title={t('leave')}
            text={leave.data ? t('leaveBalance', { days: ld(leave.data.balance) }) : undefined}
          />
        )}
        {can('expense.submit') && (
          <LinkTile
            href="/me/expenses/new"
            icon={<ReceiptText />}
            title={t('expenseNew')}
            text={t('expenseText')}
          />
        )}
        {can('expense.submit') && <LinkTile href="/me/expenses" icon={<ReceiptText />} title={t('expenses')} />}
        {can('advance.request') && (
          <LinkTile href="/me/advances" icon={<HandCoins />} title={t('advance')} text={t('advanceText')} />
        )}
        <LinkTile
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
        <LinkTile href="/me/documents" icon={<FileBadge />} title={t('documents')} />
        {can('attendance.record') && <LinkTile href="/me/timesheet" icon={<Clock />} title={t('timesheet')} />}
        {(can('performance.read_own') || can('performance.read')) && (
          <LinkTile href="/me/performance" icon={<BarChart3 />} title={t('performance')} />
        )}
        <LinkTile href="/me/account" icon={<Wallet />} title={t('account')} text={t('accountText')} />
      </div>
      {fieldPerson && fieldSection}
    </div>
  );
}
