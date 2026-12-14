'use client';
import { ArrowUpRight, CalendarClock, ClipboardCheck, Siren, TriangleAlert, Wrench, History, Settings, ShieldCheck, UserRound, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/misc';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useCan, useIsCustomer, useMe } from '@/lib/session';

function Shortcut({ href, icon, title, text }: { href: string; icon: ReactNode; title: string; text: string }) {
  return (
    <Link href={href} className="group">
      <Card className="flex h-full items-start gap-4 p-5 transition-colors group-hover:border-brand/40">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-5">{icon}</span>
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
  const me = useMe();
  const can = useCan();
  const router = useRouter();
  const isCustomer = useIsCustomer();
  // Müşteri tarafı kişinin ana sayfası portaldır.
  useEffect(() => {
    if (isCustomer) router.replace('/portal');
  }, [isCustomer, router]);
  const hour = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Istanbul' }).format(new Date()));
  const greet = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';

  return (
    <div>
      <div className="mb-8">
        <p className="text-sm text-muted">{me.tenant.name}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t(`greeting.${greet}`, { name: me.user.firstName })}</h1>
      </div>

      <h2 className="mb-3 text-sm font-semibold text-muted">{t('shortcuts')}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {can('user.read') && <Shortcut href="/users" icon={<Users />} title={t('users.title')} text={t('users.text')} />}
        {can('fault.claim') && <Shortcut href="/field/faults" icon={<Siren />} title={t('fieldFaults.title')} text={t('fieldFaults.text')} />}
        {can('fault.read') && <Shortcut href="/faults" icon={<TriangleAlert />} title={t('faults.title')} text={t('faults.text')} />}
        {can('maintenance.perform') && <Shortcut href="/field" icon={<Wrench />} title={t('field.title')} text={t('field.text')} />}
        {can('maintenance.read') && <Shortcut href="/maintenance" icon={<ClipboardCheck />} title={t('maintenance.title')} text={t('maintenance.text')} />}
        {can('oncall.read') && <Shortcut href="/on-call" icon={<CalendarClock />} title={t('onCall.title')} text={t('onCall.text')} />}
        {can('role.read') && <Shortcut href="/roles" icon={<ShieldCheck />} title={t('roles.title')} text={t('roles.text')} />}
        {can('settings.read') && <Shortcut href="/settings" icon={<Settings />} title={t('settings.title')} text={t('settings.text')} />}
        {can('audit.read') && <Shortcut href="/audit" icon={<History />} title={t('audit.title')} text={t('audit.text')} />}
        <Shortcut href="/profile" icon={<UserRound />} title={t('profile.title')} text={t('profile.text')} />
      </div>

      <Card className="mt-8 border-dashed bg-transparent p-5">
        <p className="text-sm font-medium">{t('comingTitle')}</p>
        <p className="mt-1 text-sm text-muted">{t('comingText')}</p>
      </Card>
    </div>
  );
}
