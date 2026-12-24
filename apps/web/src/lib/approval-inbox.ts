'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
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

/**
 * 32. tur (kullanıcı denemesi): "Onaylar" yalnız izin/avans/harcama gösteriyordu; parça fiyatı, portal kaydı,
 * denetim kaydı, işlenemeyen saha kaydı ve hesap silme talepleri ayrı sayfalardaydı ve "onay bekleyen yok" yanıltıyordu.
 * Her kaynak yalnız kişinin yetkisi varsa sorgulanır; sunucu da aynı yetkiyi denetler.
 */
export function useApprovalInbox(opts: { /** Menü rozeti: sayfanın kendi sorguları öne geçsin diye kısa gecikmeyle başlar. */ defer?: boolean } = {}) {
  const can0 = useCan();
  // Menü rozetleri (hiz-erisilebilirlik-05): her sayfa açılışında 8 rozet sorgusu sayfanın asıl listesiyle aynı anda
  // gidip zayıf çekimde onu geciktiriyordu. Kabuk bu sorguları açılıştan kısa süre sonra başlatır; Onaylar sayfası ve
  // ana sayfa beklemeden ister (aynı sorgu paylaşılır, iki kez gitmez).
  const [started, setStarted] = useState(!opts.defer);
  useEffect(() => {
    if (started) return;
    const id = setTimeout(() => setStarted(true), BADGE_DELAY_MS);
    return () => clearTimeout(id);
  }, [started]);
  const can: typeof can0 = (p) => started && can0(p);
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

  const qr = useQuery({ queryKey: ['approval-inbox', 'qr'], queryFn: () => api<QrPermissionPage>('/field/qr-permissions?status=PENDING&limit=20'), enabled: seeQr, staleTime: 10_000, refetchInterval: 20_000 });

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
  // Görünürlük gerçek yetkiye göredir (gecikme yalnız sorguyu bekletir; menü öğesi baştan görünür).
  const visible = {
    staff: can0('leave.approve') || can0('advance.manage') || can0('expense.approve') || can0('attendance.manage'),
    parts: can0('quote.create'),
    quotes: can0('quote.read'),
    portal: can0('portal.manage'),
    inspections: can0('inspection.manage'),
    unprocessed: can0('field.unprocessed'),
    deletion: can0('user.archive'),
    qr: can0('maintenance.manage'),
    fieldCharges: can0('account.manage'),
    contractPrice: can0('contract.manage'),
  };
  const loading =
    !started ||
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
