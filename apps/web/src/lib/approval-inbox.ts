'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, WRITE_EVENT } from '@/lib/api';
import type { FieldChargePage } from '@/lib/account';
import type { DeletionRequestRow } from '@/lib/account-deletion';
import { unprocessedCountKey, type UnprocessedPage } from '@/lib/field-unprocessed';
import type { InspectionPage } from '@/lib/inspections';
import type { PartRequestPage } from '@/lib/part-requests';
import type { CustomerUser } from '@/lib/portal';
import { useCan } from '@/lib/session';
import type { Approvals } from '@/lib/staff';
import type { ContractPriceReview, NotStartedQuotes } from '@/lib/quotes';
import type { QrPermissionPage } from '@/lib/qr-permissions';

const STALE = 30_000;
const EVERY = 60_000;
/** Menü rozet sorgularının sayfa açılışından sonra başlama gecikmesi. */
const BADGE_DELAY_MS = 2500;

type InboxKind = 'staff' | 'parts' | 'quotes' | 'portal' | 'inspections' | 'unprocessed' | 'deletion' | 'qr' | 'fieldCharges' | 'contractPrice';
/** `GET /me/approval-counts`: yetkisi olmayan kaynak null. */
type ApprovalCounts = Record<Exclude<InboxKind, 'qr'>, number | null>;

/** Görünürlük gerçek yetkiye göredir; sunucu da aynı yetkiyi denetler. */
const visibleKinds = (can: ReturnType<typeof useCan>): Record<InboxKind, boolean> => ({
  staff: can('leave.approve') || can('advance.manage') || can('expense.approve') || can('attendance.manage'),
  parts: can('quote.create'),
  quotes: can('quote.read'),
  portal: can('portal.manage'),
  inspections: can('inspection.manage'),
  unprocessed: can('field.unprocessed'),
  deletion: can('user.archive'),
  qr: can('maintenance.manage'),
  fieldCharges: can('account.manage'),
  contractPrice: can('contract.manage'),
});

/** QR izni sahada bekleyen teknisyeni ilgilendirir: ayrı ve sık (20 sn) sorulur; rozet ile sayfa aynı sorguyu paylaşır. */
const useQrRequests = (enabled: boolean) =>
  useQuery({ queryKey: ['approval-inbox', 'qr'], queryFn: () => api<QrPermissionPage>('/field/qr-permissions?status=PENDING&limit=20'), enabled, staleTime: 10_000, refetchInterval: 20_000 });

/**
 * Menü rozeti ve ana sayfa için yalnız sayılar (denetim 24.12.2026, mimari-10): 9 liste yerine tek istek.
 * Kişi bir işlem yapınca (başarılı her yazma) sayılar tazelenir; başkalarının işleri 60 sn'de bir gelir.
 */
export function useApprovalInbox(opts: { /** Menü rozeti: sayfanın kendi sorguları öne geçsin diye kısa gecikmeyle başlar (hiz-erisilebilirlik-05). */ defer?: boolean } = {}) {
  const can = useCan();
  const qc = useQueryClient();
  const [started, setStarted] = useState(!opts.defer);
  useEffect(() => {
    if (started) return;
    const id = setTimeout(() => setStarted(true), BADGE_DELAY_MS);
    return () => clearTimeout(id);
  }, [started]);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    // Art arda yazmalarda (toplu onay) tek yenileme.
    const stale = () => {
      clearTimeout(id);
      id = setTimeout(() => void qc.invalidateQueries({ queryKey: ['approval-inbox', 'counts'] }), 500);
    };
    window.addEventListener(WRITE_EVENT, stale);
    return () => {
      clearTimeout(id);
      window.removeEventListener(WRITE_EVENT, stale);
    };
  }, [qc]);
  const visible = visibleKinds(can);
  const { qr: seeQr, ...rest } = visible;
  const seeCounts = Object.values(rest).some(Boolean);
  const q = useQuery({ queryKey: ['approval-inbox', 'counts'], queryFn: () => api<ApprovalCounts>('/me/approval-counts'), enabled: started && seeCounts, staleTime: STALE, refetchInterval: EVERY });
  const qr = useQrRequests(started && seeQr);
  const c = q.data;
  const counts: Record<InboxKind, number> = {
    staff: c?.staff ?? 0,
    parts: c?.parts ?? 0,
    quotes: c?.quotes ?? 0,
    portal: c?.portal ?? 0,
    inspections: c?.inspections ?? 0,
    unprocessed: c?.unprocessed ?? 0,
    deletion: c?.deletion ?? 0,
    qr: qr.data?.count ?? 0,
    fieldCharges: c?.fieldCharges ?? 0,
    contractPrice: c?.contractPrice ?? 0,
  };
  return {
    any: Object.values(visible).some(Boolean),
    visible,
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    loading: !started || (seeCounts && q.isLoading) || (seeQr && qr.isLoading),
  };
}

/**
 * 32. tur (kullanıcı denemesi): "Onaylar" yalnız izin/avans/harcama gösteriyordu; parça fiyatı, portal kaydı,
 * denetim kaydı, işlenemeyen saha kaydı ve hesap silme talepleri ayrı sayfalardaydı ve "onay bekleyen yok" yanıltıyordu.
 * Her kaynak yalnız kişinin yetkisi varsa sorgulanır; sunucu da aynı yetkiyi denetler. Listeler yalnız Onaylar sayfasında istenir.
 */
export function useApprovalInboxLists() {
  const can = useCan();
  const seeStaff = can('leave.approve') || can('advance.manage') || can('expense.approve') || can('attendance.manage');
  const seeParts = can('quote.create');
  const seePortal = can('portal.manage');
  const seeInspections = can('inspection.manage');
  const seeUnprocessed = can('field.unprocessed');
  const seeDeletion = can('user.archive');
  // Ar-Ge tur 6 kalanları: QR okunmuyor → ofisten izin (bakım yönetimi yetkisi olan ofis onaylar).
  const seeQr = can('maintenance.manage');

  const staff = useQuery({ queryKey: ['approvals'], queryFn: () => api<Approvals>('/staff/approvals'), enabled: seeStaff, staleTime: STALE, refetchInterval: EVERY });
  const parts = useQuery({
    queryKey: ['approval-inbox', 'parts'],
    queryFn: () => api<PartRequestPage>('/fault-part-requests?view=all&status=AWAITING_PRICE&limit=5'),
    enabled: seeParts,
    staleTime: STALE,
    refetchInterval: EVERY,
  });
  // Ar-Ge 19.12.2026: onaylanıp işe dönüşmemiş teklifler (sözleşme, iş emri veya arıza kaydı bekliyor).
  const seeQuotes = can('quote.read');
  const quotes = useQuery({ queryKey: ['quotes', 'not-started'], queryFn: () => api<NotStartedQuotes>('/quotes/not-started'), enabled: seeQuotes, staleTime: STALE, refetchInterval: EVERY });
  const portal = useQuery({ queryKey: ['approval-inbox', 'portal'], queryFn: () => api<CustomerUser[]>('/customer-users?status=PENDING'), enabled: seePortal, staleTime: STALE, refetchInterval: EVERY });
  const inspections = useQuery({
    queryKey: ['approval-inbox', 'inspections'],
    queryFn: () => api<InspectionPage>('/inspections?status=PENDING_APPROVAL&limit=5'),
    enabled: seeInspections,
    staleTime: STALE,
    refetchInterval: EVERY,
  });
  const unprocessed = useQuery({
    // Menü rozeti de bu sorguyu kullanır (hata avı H10: aynı uç iki ayrı anahtarla iki kez soruluyordu).
    queryKey: unprocessedCountKey,
    queryFn: () => api<UnprocessedPage>('/field/unprocessed?status=OPEN&limit=5'),
    enabled: seeUnprocessed,
    staleTime: STALE,
    refetchInterval: EVERY,
  });
  const deletion = useQuery({
    queryKey: ['approval-inbox', 'deletion'],
    queryFn: () => api<DeletionRequestRow[]>('/account-deletion-requests?status=OPEN'),
    enabled: seeDeletion,
    staleTime: STALE,
    refetchInterval: EVERY,
  });

  const qr = useQrRequests(seeQr);

  // Denetim 24.12.2026 (urun-01): sahada teklifsiz kullanılan parça/servis; ofis fiyat girip borç yazar.
  const seeFieldCharges = can('account.manage');
  const fieldCharges = useQuery({ queryKey: ['account', 'field-charges', 'PENDING'], queryFn: () => api<FieldChargePage>('/account/field-charges'), enabled: seeFieldCharges, staleTime: STALE, refetchInterval: EVERY });
  // Denetim 24.12.2026 (urun-02): kendiliğinden eski fiyatla uzamış, zam bekleyen sözleşmeler.
  const seeContractPrice = can('contract.manage');
  const contractPrice = useQuery({ queryKey: ['contracts', 'price-review'], queryFn: () => api<ContractPriceReview>('/contracts/price-review'), enabled: seeContractPrice, staleTime: STALE, refetchInterval: EVERY });

  const s = staff.data;
  const counts = {
    staff: s ? s.leaves.length + s.advances.length + s.expenses.length + s.estimatedCheckOuts.length : 0,
    parts: parts.data?.counts.AWAITING_PRICE ?? 0,
    quotes: quotes.data?.count ?? 0,
    portal: portal.data?.length ?? 0,
    inspections: inspections.data?.counts.pendingApproval ?? 0,
    unprocessed: unprocessed.data?.openCount ?? 0,
    deletion: deletion.data?.length ?? 0,
    qr: qr.data?.count ?? 0,
    fieldCharges: fieldCharges.data?.count ?? 0,
    contractPrice: contractPrice.data?.count ?? 0,
  };
  const visible = visibleKinds(can);
  const loading =
    (seeStaff && staff.isLoading) ||
    (seeParts && parts.isLoading) ||
    (seeQuotes && quotes.isLoading) ||
    (seePortal && portal.isLoading) ||
    (seeInspections && inspections.isLoading) ||
    (seeUnprocessed && unprocessed.isLoading) ||
    (seeDeletion && deletion.isLoading) ||
    (seeQr && qr.isLoading) ||
    (seeFieldCharges && fieldCharges.isLoading) ||
    (seeContractPrice && contractPrice.isLoading);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    any: Object.values(visible).some(Boolean),
    visible,
    counts,
    total,
    loading,
    data: { staff: s, parts: parts.data, quotes: quotes.data, portal: portal.data, inspections: inspections.data, unprocessed: unprocessed.data, deletion: deletion.data, qr: qr.data, fieldCharges: fieldCharges.data, contractPrice: contractPrice.data },
    refetchStaff: staff.refetch,
  };
}
