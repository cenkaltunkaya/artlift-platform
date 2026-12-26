'use client';
import { CalendarClock, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { FaultIcon, MaintenanceIcon } from '@/components/icons';
import { FoldItem, useTabletScreen } from '@/components/ui/accordion';
import { cn } from '@/lib/cn';
import { countText, useHomeSummary } from '@/lib/home-summary';
import { useApprovalInbox } from '@/lib/approval-inbox';
import { useCan } from '@/lib/session';
import { EndingSitesCard } from '@/components/work-orders/site-cards';
import { AttendanceSection, useAttendanceBoard } from './attendance-section';
import { FaultsSection, LabelsSection, MaintenanceSection, QuotesSection } from './home-sections';
import { ImportantCard, type Attention } from './important-card';
import { useTileStats, type TileStat } from './tile-stats';
import { TopFaultsCard } from './top-faults';
import { WaitingPartsCard } from './waiting-parts';

const TILE_ICON: Record<TileStat['key'], ReactNode> = { openFaults: <FaultIcon />, maintenance: <MaintenanceIcon />, overdueMaintenance: <CalendarClock />, awaitingQuotes: <Send /> };
/** İkon rengi bölümünkiyle aynı (arıza bordo, bakım yeşil, teklif mavi); geciken bakım yalnız varken kırmızı. */
const TILE_TONE: Record<TileStat['key'], string> = { openFaults: 'text-prio-critical', maintenance: 'text-success', overdueMaintenance: 'text-muted', awaitingQuotes: 'text-brand' };

/**
 * Telefonda dört özet sayı: ince, yatay düğmeler (Cenk 26.12.2026: "bu kadar büyük kare olmasın"). Bilgisayar ve tablette
 * aynı sayılar karşılama kutusunun içindedir (HeroStats, gorsel-09).
 */
function HomeTiles() {
  const t = useTranslations('dashboard.overview');
  const tc = useTranslations('common');
  const { stats } = useTileStats();
  if (!stats.length) return null;
  return (
    <div data-testid="home-tiles" className="grid grid-cols-2 gap-2 sm:hidden">
      {stats.map((s) => (
        <Link
          key={s.key}
          href={s.href}
          className={cn('flex min-h-12 min-w-0 items-center gap-2 rounded-xl border bg-surface px-3 py-1.5 active:bg-canvas', s.tone === 'danger' && s.alert ? 'border-danger/40' : 'border-line')}
        >
          <span aria-hidden className={cn('shrink-0 [&>svg]:size-4.5', s.key === 'overdueMaintenance' && s.alert ? 'text-danger' : TILE_TONE[s.key])}>
            {TILE_ICON[s.key]}
          </span>
          <span className={cn('text-lg leading-none font-semibold tabular-nums', s.tone === 'danger' && s.alert && 'text-danger')}>{s.value}</span>
          <span className="min-w-0 flex-1 text-xs leading-tight text-muted">
            {t(`tileShort.${s.key}`)}
            {s.failed && (
              <span data-testid="tile-load-error" className="block text-danger">
                {tc('loadError.short')}
              </span>
            )}
          </span>
        </Link>
      ))}
    </div>
  );
}

const COLUMN = 'max-lg:contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5';

/**
 * Ana sayfa (26.12.2026, Cenk; docs/01 "Ana sayfa düzeni"): özet sayılar, varsa Önemli işler, sonra sabit sırayla Arızalar,
 * Bakımlar, Teklif takip, Etiket takibi. Her bölüm yalnız kişinin o birimi görme yetkisi varsa yüklenir ve gösterilir.
 */
export function DashboardOverview({ labelsHref, after }: { /** Etiket takibi gösterilecekse "Tümü" adresi. */ labelsHref?: string; after?: ReactNode }) {
  const can = useCan();
  const seeFaults = can('fault.read');
  const seeMaintenance = can('maintenance.read');
  const seeQuotes = can('quote.read');
  const seeContracts = can('contract.read');
  const seeStock = can('stock.read');
  const seeWorkOrders = can('workorder.read');
  // Onaylar kutusuyla aynı sorgular (menü rozetiyle paylaşılır; yetkisi olmayan kaynak sorgulanmaz).
  const inbox = useApprovalInbox();
  // mimari-10: sayılar tek istekten gelir (`GET /home-summary`; karşılama kutusuyla ortak).
  const { box } = useHomeSummary();
  const seeAttendance = can('attendance.read');
  const board = useAttendanceBoard();
  const faults = box('faults');
  // Ar-Ge 19.12.2026: onaylanıp işe dönüşmemiş teklif (sözleşme/iş emri/arıza kaydı açılmamış) sahipsiz kalmasın.
  const notStarted = box('quotesNotStarted');
  const contracts = box('contracts');
  const critical = box('stockCritical');
  const overdue = box('workOrdersOverdue');

  const trapped = faults.data?.counts.TRAPPED ?? 0;
  // "Onay bekleyen iş": işe dönüşmeyen teklif ve işlenemeyen saha kaydı kendi kutularında ayrı sayılır.
  const { counts: ic, visible: iv } = inbox;
  const approvals = ic.staff + ic.parts + ic.portal + ic.inspections + ic.deletion;
  const seeApprovals = iv.staff || iv.parts || iv.portal || iv.inspections || iv.deletion;
  // Havuzdaki arıza, süresi dolan teklif ve etiketler kendi bölümlerinde görünür; burada yinelenmez.
  const candidates: (Attention | false | 0 | undefined)[] = [
    seeFaults && trapped > 0 && { key: 'trapped', tone: 'danger', count: trapped, href: '/faults?trapped=true' },
    seeWorkOrders && overdue.data && overdue.data.count > 0 && { key: 'overdueWork', tone: 'danger', count: countText(overdue.data), href: '/work-orders?tab=overdue' },
    seeApprovals && !inbox.loading && approvals > 0 && { key: 'approvals', tone: 'warning', count: approvals, href: '/staff/approvals' },
    iv.unprocessed && ic.unprocessed > 0 && { key: 'unprocessed', tone: 'warning', count: ic.unprocessed, href: '/field-unprocessed?status=OPEN' },
    seeQuotes && notStarted.data && notStarted.data.count > 0 && { key: 'quotesNotStarted', tone: 'warning', count: notStarted.data.count, href: '/quotes?view=not_started' },
    seeContracts && contracts.data && contracts.data.count > 0 && { key: 'contractsEnding', tone: 'warning', count: countText(contracts.data), href: '/contracts' },
    seeStock && critical.data && critical.data.count > 0 && { key: 'stockCritical', tone: 'warning', count: countText(critical.data), href: '/stock/materials?belowCritical=true' },
  ];
  const attention = candidates.filter((x): x is Attention => !!x);
  // Kaynaklardan biri hiç alınamadıysa kart bunu söyler (denetim 24.12, web-kod-09, gorsel-01).
  const sources = [seeFaults && faults, seeQuotes && notStarted, seeContracts && contracts, seeWorkOrders && overdue, seeStock && critical, seeAttendance && board];
  const failed = sources.some((q) => q && q.isError && q.data === undefined);

  return (
    <div className="mb-6 flex flex-col gap-3 empty:hidden sm:gap-5">
      <HomeTiles />
      <ImportantCard
        late={(board.data?.items ?? []).filter((i) => i.late).map((i) => `${i.user.firstName} ${i.user.lastName}`)}
        attention={attention} sources={sources} failed={failed} />
      {/* Telefonda sıra Cenk'in dediği gibi (Arızalar, Bakımlar, Teklif takip, Etiket takibi); bilgisayarda iki sütun, kart
          boyları farklı olunca boşluk kalmaz. */}
      <div className="flex flex-col gap-3 empty:hidden sm:gap-5 lg:grid lg:grid-cols-2 lg:items-start">
        <div className={COLUMN}>
          {seeFaults && <div className="max-lg:order-1"><FaultsSection /></div>}
          {seeQuotes && <div className="max-lg:order-3"><QuotesSection /></div>}
          {seeFaults && <div className="max-lg:order-7"><PhoneFold><TopFaultsCard /></PhoneFold></div>}
        </div>
        <div className={COLUMN}>
          {seeMaintenance && <div className="max-lg:order-2"><MaintenanceSection /></div>}
          {labelsHref && <div className="max-lg:order-4"><LabelsSection href={labelsHref} /></div>}
          {/* 26.12.2026 (Cenk): kim mesaide, kim başlatmadı; telefonda bölümlerin en altında. */}
          {seeAttendance && <div id="mesai" className="scroll-mt-20 max-lg:order-8"><AttendanceSection /></div>}
          {/* 24.12.2026 (Cenk): bitişine 10 günden az kalan şantiyeler; boşsa görünmez. */}
          {seeWorkOrders && <div className="max-lg:order-5 empty:hidden [&>*]:mb-0"><EndingSitesCard /></div>}
          {seeFaults && <div className="max-lg:order-6 empty:hidden"><WaitingPartsCard /></div>}
        </div>
      </div>
      {after && <div className="flex flex-col gap-3 empty:hidden sm:gap-5 [&>*]:mb-0">{after}</div>}
    </div>
  );
}

/** Telefonda kapalı başlayan kart (ekran-telefon-13: ana sayfa 4,5 ekrandı); başlığa dokununca açılır. Tablet ve bilgisayarda hep açık. */
function PhoneFold({ children }: { children: ReactNode }) {
  const tablet = useTabletScreen();
  const [open, setOpen] = useState(false);
  if (tablet) return <>{children}</>;
  return (
    <FoldItem open={open} onToggle={() => setOpen((o) => !o)}>
      {children}
    </FoldItem>
  );
}
