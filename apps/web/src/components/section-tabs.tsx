'use client';
import { useTranslations } from 'next-intl';
import { REPORT_MENU_PERMS } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { PageTabs } from './ui/page-tabs';

/**
 * Menü sadeleştirmede (19.12.2026) tek maddede birleşen sayfaların sekmeleri. Her sekme kendi izniyle görünür;
 * sunucu her isteği ayrıca denetler.
 */

/** Finans → Ay sonu: Borç yazılacaklar + Faturalanacaklar / BAYT. */
export function MonthEndTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('monthEnd')}
      tabs={[
        { href: '/account/pending', label: t('pendingCharges'), show: can('account.read') },
        { href: '/account/invoicing', label: t('invoicing'), show: can('account.read') },
      ]}
    />
  );
}

/** Personel → Personel kartları + Giriş ve rol (kullanıcılar). */
export function StaffTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('users')}
      tabs={[
        { href: '/staff', label: t('staffCards'), show: can('staff.read') },
        { href: '/users', label: t('usersTab'), show: can('user.read') },
      ]}
    />
  );
}

/** Personel → Avans ve harcamalar. */
export function AdvanceExpenseTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('advancesExpenses')}
      tabs={[
        { href: '/staff/advances', label: t('advances'), show: can('advance.manage') },
        { href: '/staff/expenses', label: t('expenses'), show: can('expense.approve') },
      ]}
    />
  );
}

/** Raporlar: ilk sekme Yönetim paneli. */
export function ReportsTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('reports')}
      tabs={[
        { href: '/reports/dashboard', label: t('reportsDashboard'), show: can('report.dashboard') },
        // Denetim 24.12.2026 (urun-29): Ay özeti ayrı rapor değil, Yönetim panelinin yanındaki sekme.
        { href: '/reports/month-overview', label: t('monthOverviewTab'), show: can('report.dashboard') },
        { href: '/reports', label: t('reports'), show: REPORT_MENU_PERMS.some((p) => can(p)) },
      ]}
    />
  );
}

/** urun-29: "Sorunlu asansörler" — Tekrar eden arızalar + En çok arıza yapanlar aynı sorunun iki görünümü. */
export function ProblemElevatorsTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('problemElevators')}
      tabs={[
        { href: '/faults/stats', label: t('topFaultsTab'), show: can('fault.read') },
        { href: '/reports/repeat-faults', label: t('repeatFaultsTab'), show: can('report.read') && can('fault.read') },
      ]}
    />
  );
}

/** urun-29: "Gelir" — Ciro (hareket dökümü) + Bakım geliri (asansör başına). */
export function RevenueTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('revenueTabs')}
      tabs={[
        { href: '/reports/revenue', label: t('revenueTab'), show: can('report.dashboard') },
        { href: '/reports/maintenance-revenue', label: t('maintenanceRevenueTab'), show: can('report.read') && can('contract.read') },
      ]}
    />
  );
}

/** Satış → Sözleşmeler + Sözleşmesiz asansörler. */
export function ContractsTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('contracts')}
      tabs={[
        { href: '/contracts', label: t('contracts'), show: can('contract.read') },
        { href: '/contracts/uncovered', label: t('uncoveredElevators'), show: can('contract.read') },
      ]}
    />
  );
}

/** Stok → Satın alma: Siparişler + Tedarikçiler. */
export function PurchasingTabs() {
  const t = useTranslations('nav');
  const can = useCan();
  return (
    <PageTabs
      label={t('purchaseOrders')}
      tabs={[
        { href: '/stock/purchase-orders', label: t('purchaseOrdersTab'), show: can('stock.read') },
        { href: '/stock/suppliers', label: t('suppliersTab'), show: can('stock.read') },
      ]}
    />
  );
}
