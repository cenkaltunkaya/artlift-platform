'use client';
import { CalendarRange, ChevronRight, Gauge, Plus, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { AttendancePrompt } from '@/components/staff/parts';
import { DashboardOverview } from '@/components/dashboard/overview';
import { SetupCard } from '@/components/dashboard/setup-card';
import { HeroStats } from '@/components/dashboard/tile-stats';
import { UrgentPartsStrip } from '@/components/part-requests/office';
import { EnablePushBanner } from '@/components/messages/push-card';
import { LabelSummaryTile } from '@/components/inspections/dashboard-tile';
import { TodayWork } from '@/components/field/today-work';
import { TodayTasks } from '@/components/tasks/today-tasks';
import { EndingSitesCard } from '@/components/work-orders/site-cards';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useCan, useIsCustomer, useMe } from '@/lib/session';

/** Yönetim paneline giden bağlantı: telefonda tek satırlık şerit, bilgisayarda açıklamalı kart. */
function ManagementPanelLink() {
  const t = useTranslations('dashboard');
  return (
    <Link
      href="/reports/dashboard"
      className="group flex min-h-12 items-center gap-3 rounded-xl border border-brand/30 bg-brand-soft px-3 py-2 transition-colors hover:border-brand sm:gap-4 sm:px-5 sm:py-4"
    >
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand shadow-sm shadow-brand/30 sm:size-11 sm:rounded-xl [&>svg]:size-4 sm:[&>svg]:size-5">
        <Gauge />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-brand-strong">{t('reportsPanel.title')}</span>
        <span className="block text-sm text-muted max-sm:hidden">{t('reportsPanel.text')}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-brand" aria-hidden />
    </Link>
  );
}

/** Ar-Ge tur 9: yönetim paneli bağlantısının yanında küçük "Bu ay" bağlantısı (ay özeti). */
function MonthOverviewLink() {
  const t = useTranslations('dashboard');
  return (
    <Link
      href="/reports/month-overview"
      aria-label={t('monthCard.open')}
      className="group flex min-h-12 items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2 transition-colors hover:border-brand sm:px-4"
    >
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4">
        <CalendarRange />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{t('monthCard.title')}</span>
        <span className="block truncate text-note text-muted max-sm:hidden">{t('monthCard.text')}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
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
  // Saha personeli: arıza üstlenen veya bakım yapan, ama tüm arızaları yöneten ofis değil.
  const fieldUser = !isCustomer && (can('fault.claim') || can('maintenance.perform')) && !can('fault.read');
  // Gece yarısından sonra "Günaydın" denmez (nöbetçi, geç çalışan).
  const greet = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';

  return (
    <div>
      {/* Telefonda karşılama tek satır (denetim 24.12.2026, ekran-telefon-13): ilk ekran işe kalsın. */}
      {/* Bilgisayar ve tablette (denetim 24.12.2026, gorsel-09): kutu 170 pikselden ~120 piksele indi ve dört özet sayı içine
          alındı; "Dikkat isteyenler" ilk ekranda görünür. Kuyu çizgisi motifi sağda korunur. */}
      <section data-testid="home-hero" className="relative mb-6 overflow-hidden rounded-2xl bg-night px-5 py-5 text-white max-sm:mb-3 max-sm:px-4 max-sm:py-3 sm:mb-5 sm:px-6 sm:py-4">
        <div aria-hidden className="pointer-events-none absolute -end-20 -top-28 size-96 rounded-full bg-brand/35 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-24 hidden w-px bg-white/10 sm:block" />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 end-36 hidden w-px bg-white/5 sm:block" />
        <div className="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <h1 title={t('heroText')} className="truncate text-2xl font-semibold tracking-tight max-sm:text-lg">{t(`greeting.${greet}`, { name: me.user.firstName })}</h1>
            <p className="truncate text-sm font-medium text-white/60 max-lg:hidden">
              {me.tenant.name} · {today}
            </p>
          </div>
          {/* Telefonda aynı işler alttaki "+" düğmesinde; ilk ekran sayılara kalsın (Ar-Ge 19.12.2026). */}
          <div className="flex flex-wrap gap-2 max-sm:hidden">
            {can('fault.open') && (
              <Link href="/faults/new" className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-on-brand shadow-sm hover:bg-brand-strong">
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
        {!isCustomer && <HeroStats className="relative mt-3 max-sm:hidden" />}
      </section>

      {/* 24.12.2026 (Cenk): "Günü başlat / bitir" ana sayfada yalnız hatırlatma olarak, karşılama bandının hemen altında
          (aşağıda kaybolmasın): mesai başlangıcına/bitişine 15 dk kala çıkar, basılınca kalkar; kart Benim işlerim'de
          hep durur. Cenk'in 8. kararı (19.12.2026): yalnız puantajı tutulanlara, firma sahibine değil. */}
      {!isCustomer && can('attendance.record') && !me.isOwner && <AttendancePrompt />}
      {/* Uyarılar üst bandın altında (Cenk 17.12). */}
      {!isCustomer && can('quote.create') && <UrgentPartsStrip />}
      {!isCustomer && can('fault.claim') && <EnablePushBanner />}
      {/* Ar-Ge tur 7: firma telefonu boşsa portaldaki "Firmayı ara" düğmesi görünmez; yöneticiye küçük uyarı. */}
      {!isCustomer && can('settings.manage') && !me.tenant.phone && (
        <Link
          href="/settings"
          data-testid="company-phone-missing-home"
          className="mb-4 flex items-center gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-sm text-warning hover:underline"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{t('companyPhoneMissing')}</span>
          <ChevronRight className="size-4 shrink-0" aria-hidden />
        </Link>
      )}
      {/* 31. tur: saha personelinin sabah ilk sorusu "bugün nereye gidiyorum?" */}
      {fieldUser && <TodayWork />}
      {/* Ar-Ge tur 11: geciken ve bugünkü görevlerim (hiç yoksa görünmez) */}
      {!isCustomer && can('task.read') && <TodayTasks />}
      {/* Aşama 13: yetkiliye yönetim paneline giden bağlantı; 19.12.2026'dan beri sayı kutularının altında (telefonda tek satır). */}
      {!isCustomer && <DashboardOverview afterTiles={
            can('report.dashboard') ? (
              <div className="grid gap-2 sm:grid-cols-[2fr_1fr] sm:gap-3">
                <ManagementPanelLink />
                <MonthOverviewLink />
              </div>
            ) : undefined
          } />}
      {/* Denetim 24.12.2026 (urun-21): ilk kurulum adımları; gizlenene kadar görünür. Sayıları ilk ekrandan itmesin diye altta. */}
      {!isCustomer && can('settings.manage') && <SetupCard />}
      {/* 24.12.2026 (Cenk): bitişine 10 günden az kalan şantiyeler (yalnız iş emri görme izniyle; boşsa görünmez). Telefonda sayı kutularını aşağı itmesin diye onların altında. */}
      {!isCustomer && can('workorder.read') && <EndingSitesCard />}
      {!isCustomer && !fieldUser && (can('inspection.read') || can('inspection.manage')) && (
        <LabelSummaryTile href={can('inspection.manage') || !can('inspection.record') ? '/inspections' : '/field/inspections'} />
      )}
      {/* Denetim 24.12.2026 (urun-28): 14 maddelik "Kısayollar" kutusu kaldırıldı; hepsi menüde, aramada ve kişiye göre
          düzenlenen Hızlı menüde (+) var. Telefonda sayfayı uzatıp asıl sayıları aşağı itiyordu. */}
      {/* Teknisyende etiket durumu sahada az işe yarar (kullanıcı denemesi): en alta indi. */}
      {fieldUser && (can('inspection.read') || can('inspection.manage')) && (
        <div className="mt-6">
          <LabelSummaryTile href={can('inspection.manage') || !can('inspection.record') ? '/inspections' : '/field/inspections'} />
        </div>
      )}
    </div>
  );
}
