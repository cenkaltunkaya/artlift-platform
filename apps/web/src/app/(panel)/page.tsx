'use client';
import { ArrowUpRight, ChevronRight, Gauge, PieChart, IdCard, Inbox, CalendarClock, Plus, ClipboardCheck, Siren, TriangleAlert, Wrench, History, Settings, ShieldCheck, UserRound, Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/misc';
import { AttendanceCard } from '@/components/staff/parts';
import { DashboardOverview } from '@/components/dashboard/overview';
import { UrgentPartsStrip } from '@/components/part-requests/office';
import { EnablePushBanner } from '@/components/messages/push-card';
import { LabelSummaryTile } from '@/components/inspections/dashboard-tile';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useCan, useIsCustomer, useMe } from '@/lib/session';

function Shortcut({ href, icon, title, text }: { href: string; icon: ReactNode; title: string; text: string }) {
  return (
    <Link href={href} className="group">
      <Card className="flex h-full items-start gap-4 p-5 transition-all group-hover:-translate-y-0.5 group-hover:border-brand/40 group-hover:shadow-md group-hover:shadow-ink/5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand ring-1 ring-brand/15 transition-colors group-hover:bg-brand group-hover:text-white [&>svg]:size-5">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 font-medium">
            {title}
            <ArrowUpRight className="size-4 text-muted opacity-0 transition-opacity group-hover:opacity-100 rtl:-scale-x-100" aria-hidden />
          </span>
          <span className="mt-0.5 block text-sm text-muted">{text}</span>
        </span>
      </Card>
    </Link>
  );
}

export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const me = useMe();
  const can = useCan();
  const router = useRouter();
  const isCustomer = useIsCustomer();
  // Müşteri tarafı kişinin ana sayfası portaldır.
  useEffect(() => {
    if (isCustomer) router.replace('/portal');
  }, [isCustomer, router]);
  const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Istanbul' }).format(new Date()));
  const today = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'Europe/Istanbul' }).format(new Date());
  const greet = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';

  return (
    <div>
      {!isCustomer && can('quote.create') && <UrgentPartsStrip />}
      {!isCustomer && can('fault.claim') && <EnablePushBanner />}
      <section className="relative mb-8 overflow-hidden rounded-2xl bg-night px-6 py-7 text-white sm:px-8 sm:py-9">
        <div aria-hidden className="pointer-events-none absolute -end-20 -top-28 size-96 rounded-full bg-brand/35 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-24 hidden w-px bg-white/10 sm:block" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-36 hidden w-px bg-white/5 sm:block" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white/60">
              {me.tenant.name} · {today}
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-[30px] sm:leading-tight">{t(`greeting.${greet}`, { name: me.user.firstName })}</h1>
            <p className="mt-2 max-w-xl text-[15px] text-white/65">{t('heroText')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('fault.open') && (
              <Link href="/faults/new" className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-white shadow-sm hover:bg-brand-strong">
                <Plus className="size-4" aria-hidden />
                {t('quickFault')}
              </Link>
            )}
            {can('customer.create') && (
              <Link href="/customers/new" className="inline-flex h-10 items-center gap-2 rounded-lg bg-white/10 px-4 text-sm font-medium text-white ring-1 ring-white/15 ring-inset hover:bg-white/15">
                <Plus className="size-4" aria-hidden />
                {t('quickCustomer')}
              </Link>
            )}
          </div>
        </div>
      </section>

      {!isCustomer && can('attendance.record') && (
        <div className="mb-6 max-w-xl">
          <AttendanceCard />
        </div>
      )}
      {/* Aşama 13: yetkiliye yönetim paneline giden belirgin bağlantı (ofisin ana sayfası değişmez) */}
      {!isCustomer && can('report.dashboard') && (
        <Link
          href="/reports/dashboard"
          className="group mb-6 flex items-center gap-4 rounded-xl border border-brand/30 bg-brand-soft px-4 py-4 transition-colors hover:border-brand sm:px-5"
        >
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-sm shadow-brand/30 [&>svg]:size-5">
            <Gauge />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-brand-strong">{t('reportsPanel.title')}</span>
            <span className="block text-sm text-muted">{t('reportsPanel.text')}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-brand rtl:rotate-180" aria-hidden />
        </Link>
      )}
      {!isCustomer && <DashboardOverview />}
      {!isCustomer && (can('inspection.read') || can('inspection.manage')) && (
        <LabelSummaryTile href={can('inspection.manage') || !can('inspection.record') ? '/inspections' : '/field/inspections'} />
      )}
      <h2 className="mb-3 text-sm font-semibold text-muted">{t('shortcuts')}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {can('user.read') && <Shortcut href="/users" icon={<Users />} title={t('users.title')} text={t('users.text')} />}
        {can('fault.claim') && <Shortcut href="/field/faults" icon={<Siren />} title={t('fieldFaults.title')} text={t('fieldFaults.text')} />}
        {can('fault.read') && <Shortcut href="/faults" icon={<TriangleAlert />} title={t('faults.title')} text={t('faults.text')} />}
        {can('maintenance.perform') && <Shortcut href="/field" icon={<Wrench />} title={t('field.title')} text={t('field.text')} />}
        {!isCustomer && can('report.read') && <Shortcut href="/reports" icon={<PieChart />} title={t('reports.title')} text={t('reports.text')} />}
        {can('maintenance.read') && <Shortcut href="/maintenance" icon={<ClipboardCheck />} title={t('maintenance.title')} text={t('maintenance.text')} />}
        {!isCustomer && (can('leave.request') || can('expense.submit')) && <Shortcut href="/me" icon={<UserRound />} title={t('me.title')} text={t('me.text')} />}
        {(can('leave.approve') || can('advance.manage') || can('expense.approve') || can('attendance.manage')) && <Shortcut href="/staff/approvals" icon={<Inbox />} title={t('approvals.title')} text={t('approvals.text')} />}
        {can('staff.read') && <Shortcut href="/staff" icon={<IdCard />} title={t('staffCards.title')} text={t('staffCards.text')} />}
        {can('oncall.read') && <Shortcut href="/on-call" icon={<CalendarClock />} title={t('onCall.title')} text={t('onCall.text')} />}
        {can('role.read') && <Shortcut href="/roles" icon={<ShieldCheck />} title={t('roles.title')} text={t('roles.text')} />}
        {can('settings.read') && <Shortcut href="/settings" icon={<Settings />} title={t('settings.title')} text={t('settings.text')} />}
        {can('audit.read') && <Shortcut href="/audit" icon={<History />} title={t('audit.title')} text={t('audit.text')} />}
        <Shortcut href="/profile" icon={<UserRound />} title={t('profile.title')} text={t('profile.text')} />
      </div>
    </div>
  );
}
