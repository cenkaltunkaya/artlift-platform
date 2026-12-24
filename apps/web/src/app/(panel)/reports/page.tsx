'use client';
import { useQuery } from '@tanstack/react-query';
import {
  BadgeCheck,
  CalendarCheck,
  CalendarRange,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  FolderDown,
  Gauge,
  HardHat,
  History,
  Package,
  PieChart,
  TriangleAlert,
  Users,
  Wallet,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { NoAccess } from '@/components/reports/parts';
import { cn } from '@/lib/cn';
import { LinkButton } from '@/components/ui/button';
import { Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { REPORT_MENU_PERMS, type Catalog } from '@/lib/reports';
import { useCan } from '@/lib/session';
import { ReportsTabs } from '@/components/section-tabs';

const GROUP_ICON: Record<string, ReactNode> = {
  dashboard: <Gauge />,
  maintenance: <ClipboardCheck />,
  fault: <TriangleAlert />,
  quote: <FileText />,
  workOrder: <HardHat />,
  inspection: <BadgeCheck />,
  account: <Wallet />,
  stock: <Package />,
  staff: <Users />,
  profit: <ChartNoAxesCombined />,
  downloads: <History />,
};

const BAND_KEY = 'artlift.reports.band';

/**
 * Raporlar menüsü (B.2): kişinin görebildiği başlıklar sunucudan gelir (yetkisi olmayan başlık hiç dönmez).
 * Mevcut listeler yeniden yazılmaz: rapora dokununca liste ekranı süzgeçleri dolu açılır.
 */
export default function ReportsPage() {
  const t = useTranslations('reports.catalog');
  const tp = useTranslations('reportPages');
  const can = useCan();
  const allowed = REPORT_MENU_PERMS.some((p) => can(p));
  const q = useQuery({ queryKey: ['reports', 'catalog'], queryFn: () => api<Catalog>('/reports/catalog'), enabled: allowed });
  const groups = q.data?.groups ?? [];
  const dashboard = groups.find((g) => g.key === 'dashboard');
  const rest = groups.filter((g) => g.key !== 'dashboard');
  // Bu kişide en son kaç özet kutusu vardı (yetkiye göre 0-3): yükleme iskeleti aynı sayıda kutuyla yer tutar.
  const bandCount = q.data ? (dashboard?.items.length ?? 0) : null;
  const [bandGuess, setBandGuess] = useState(0);
  useLayoutEffect(() => {
    try {
      if (bandCount === null) setBandGuess(Number(localStorage.getItem(BAND_KEY) ?? 0) || 0);
      else localStorage.setItem(BAND_KEY, String(bandCount));
    } catch {
      // depolama kapalı: iskelet bandsız çizilir
    }
  }, [bandCount]);
  if (!allowed) return <NoAccess />;
  return (
    <div className="flex flex-col gap-6">
      <ReportsTabs />
      <PageHeader
        icon={<PieChart />}
        title={tp('menu.title')}
        description={tp('menu.description')}
        actions={
          can('report.export') ? (
            <LinkButton href="/reports/exports" variant="secondary">
              <FolderDown className="size-4" aria-hidden />
              {tp('menu.myFiles')}
            </LinkButton>
          ) : undefined
        }
      />
      {/* Özet sayfaları (yönetim paneli, gün sonu özeti) üstte koyu bant; kişi yalnız yetkisi olanları görür. */}
      {dashboard && (
        <div className={cn('grid gap-3', dashboard.items.length > 1 && 'md:grid-cols-2', dashboard.items.length > 2 && 'xl:grid-cols-3')}>
          {dashboard.items.map((i) => (
            <Link
              key={i.key}
              href={i.path}
              className="group flex items-center gap-4 rounded-2xl bg-night px-5 py-5 text-white transition-colors hover:bg-night/90 sm:px-6"
            >
              <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand [&>svg]:size-6">
                {i.key === 'daySummary' ? <CalendarCheck /> : i.key === 'monthOverview' ? <CalendarRange /> : <Gauge />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-semibold">{t(`dashboard.${i.key}.name`)}</span>
                <span className="block text-sm text-white/65">{t(`dashboard.${i.key}.description`)}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-white/60 rtl:rotate-180" aria-hidden />
            </Link>
          ))}
        </div>
      )}
      {/* Özet bandının yeri yüklenirken de ayrılır: veri gelince aşağıdaki kutular kaymaz (hiz-erisilebilirlik-07). */}
      {!q.data && bandGuess > 0 && (
        <div aria-hidden className={cn('grid gap-3', bandGuess > 1 && 'md:grid-cols-2', bandGuess > 2 && 'xl:grid-cols-3')}>
          {Array.from({ length: bandGuess }, (_, i) => (
            <Skeleton key={i} className="h-[121px] rounded-2xl xl:h-32" />
          ))}
        </div>
      )}
      {!q.data ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rest.map((g) => (
            <Card key={g.key} className="min-w-0">
              <CardHeader icon={GROUP_ICON[g.key]} title={t(`${g.key}._title`)} />
              <ul className="divide-y divide-line">
                {g.items.map((i) => (
                  <li key={i.key}>
                    <Link
                      href={i.path}
                      className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-canvas/70 focus-visible:bg-canvas focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{t(`${g.key}.${i.key}.name`)}</span>
                        <span className="block text-[0.8125rem] text-muted">{t(`${g.key}.${i.key}.description`)}</span>
                      </span>
                      {i.exportKey && can('report.export') && (
                        <Badge className="shrink-0">
                          <FileSpreadsheet className="size-3" aria-hidden />
                          {tp('menu.excel')}
                        </Badge>
                      )}
                      <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
