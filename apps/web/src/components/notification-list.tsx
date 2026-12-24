'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, ClipboardCheck, FilePenLine, FileText, HardHat, Megaphone, MessagesSquare, Package, UserCheck, Wallet, type LucideIcon } from 'lucide-react';
import { FaultIcon } from '@/components/icons';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/** Bildirim türünün ilk parçasına göre ikon (fault.new → fault). */
const TYPE_ICON: Record<string, LucideIcon> = {
  fault: FaultIcon,
  workorder: HardHat,
  inspection: ClipboardCheck,
  quote: FileText,
  contract: FilePenLine,
  stock: Package,
  portal: UserCheck,
  account: Wallet,
};
/**
 * Müşteri bildirimleri hep "portal." ile başlar; arıza, duyuru, teklif ayırt edilsin diye ikinci parçaya bakılır
 * (ekran-portal-21). Sıra önemli: ilk uyan önek kazanır; hiçbiri uymazsa TYPE_ICON.portal.
 */
const PORTAL_ICON: [string, LucideIcon][] = [
  ['fault', FaultIcon],
  ['announcement', Megaphone],
  ['message', MessagesSquare],
  ['maintenance', ClipboardCheck],
  ['work_order', HardHat],
  ['quote', FileText],
  ['contract', FilePenLine],
  ['inspection', ClipboardCheck],
  ['payment', Wallet],
  ['account', Wallet],
];
export function notificationIcon(type: string): LucideIcon {
  const [head = '', rest = ''] = type.split('.');
  if (head === 'portal') return PORTAL_ICON.find(([p]) => rest.startsWith(p))?.[1] ?? UserCheck;
  return TYPE_ICON[head] ?? Bell;
}

export type NotificationData = Record<string, unknown>;
export type Notification = { id: string; type: string; title: string; body: string; data: NotificationData; readAt: string | null; createdAt: string };
/** Ekranda tek satır: aynı işin art arda gelen tekrarları birleşmiş hali (kayıtlar sunucuda ayrı durur). */
export type NotificationGroup = Notification & { ids: string[]; count: number };

/** Birleştirmede "aynı kayıt" sayılan kimlik alanları (sırayla ilk bulunan). */
const REF_KEYS = ['faultId', 'workOrderId', 'quoteId', 'contractId', 'maintenanceId', 'partRequestId', 'inspectionId', 'leaveId', 'advanceId', 'expenseId', 'assignmentId', 'movementId', 'depotId', 'materialId', 'taskId', 'conversationId'];
/** Bu süre içinde gelen aynı tür + aynı kayıt bildirimleri tek satır olur. */
const MERGE_WINDOW_MS = 60 * 60_000;

const groupKey = (n: Notification) => {
  const d = n.data ?? {};
  const ref = REF_KEYS.find((k) => typeof d[k] === 'string');
  // Kayda bağlı değilse aynı metin + aynı veri (ör. "Aralık için size 3 bakım devredildi" art arda 3 kez).
  return ref ? `${n.type}|${ref}=${String(d[ref])}` : `${n.type}|${n.title}|${n.body}|${JSON.stringify(d)}`;
};

/**
 * Aynı türden ve aynı kayda ait bildirimler, en yenisinden itibaren 1 saat içinde geldiyse tek satır olur ("×3").
 * Liste en yeniden eskiye sıralıdır; satır en yeni bildirimi gösterir, biri okunmamışsa okunmamış sayılır.
 */
export function groupNotifications(items: Notification[]): NotificationGroup[] {
  const out: NotificationGroup[] = [];
  const open = new Map<string, NotificationGroup>();
  for (const n of items) {
    const k = groupKey(n);
    const g = open.get(k);
    if (g && new Date(g.createdAt).getTime() - new Date(n.createdAt).getTime() <= MERGE_WINDOW_MS) {
      g.ids.push(n.id);
      g.count += 1;
      if (!n.readAt) g.readAt = null;
      continue;
    }
    const fresh: NotificationGroup = { ...n, ids: [n.id], count: 1 };
    open.set(k, fresh);
    out.push(fresh);
  }
  return out;
}

/** Bildirim verisinde para olarak gelen alanlar (sunucu "3000.00" biçiminde saklar). */
const MONEY_KEYS = new Set(['amount', 'total', 'cashPart', 'ownPart']);

/** Bildirimin başlığı ve gideceği adres (zil ve "Tüm bildirimler" sayfası aynı kuralı kullanır). */
export function useNotificationView() {
  const tAll = useTranslations();
  const can = useCan();
  const day = useDay();
  const money = useQuoteFormat().money;
  const fmt = useFormatter();
  // Veride takvim günleri "2026-12-16" olarak saklanır; metinde kullanıcının dilinde gösterilir ("16 Ara 2026").
  const params = (data: NotificationData) =>
    Object.fromEntries(
      Object.entries(data ?? {})
        .filter(([, v]) => v === null || typeof v !== 'object')
        .map(([k, v]) => [
          k,
          typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
            ? day(v)
            : // 24.12.2026 denetim (ekran-masaustu-saha-07): tutar "3000.00" yerine "₺3.000,00", gün "3.0" yerine "3" ("2.5" → "2,5").
              typeof v === 'string' && MONEY_KEYS.has(k) && /^-?\d+\.\d{2}$/.test(v)
              ? money(v)
              : typeof v === 'string' && k === 'days' && /^\d+\.\d$/.test(v)
                ? fmt.number(Number(v), { maximumFractionDigits: 1, numberingSystem: 'latn' })
                : typeof v === 'number'
                  ? v
                  : String(v),
        ]),
    );
  // Başlık çeviri anahtarı olabilir (notifications.fault.new); değişkenler bildirimin verisinden gelir.
  const title = (n: Notification) => (tAll.has(n.title) ? tAll(n.title, params(n.data)) : n.title);
  const str = (d: NotificationData, k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null);
  // Bildirimin kendi adresi (data.url) her zaman önce gelir: müşteri bildirimlerinde sunucu yalnız portal adresi
  // döndürür (kayıt kimlikleri yanıtta yoktur). Kullanıcı denemesi: müşteri zile dokununca personel sayfası açılıp
  // "yetkiniz yok" diyordu. Yalnız site içi adres kabul edilir ("//başka-site" gibi dış adresler değil).
  const urlHref = (n: Notification): string | null => {
    const u = n.data?.url;
    return typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\') ? u : null;
  };
  // Ek istekler 1: acil parça talebi bildirimleri ofiste talep ekranına, teknisyende arızanın saha ekranına gider.
  const partRequestHref = (n: Notification): string | null => {
    const d = n.data ?? {};
    const pr = str(d, 'partRequestId');
    if (!pr) return null;
    const toTech = n.type === 'fault.parts_approved' || n.type === 'fault.parts_rejected';
    if (!toTech && can('quote.create')) return `/part-requests/${pr}`;
    const f = str(d, 'faultId');
    if (f) return can('fault.claim') && toTech ? `/field/faults/${f}` : can('fault.read') ? `/faults/${f}` : `/field/faults/${f}`;
    return null;
  };
  // Aşama 12: personel bildirimleri kaydın kendi sayfasına (çalışan ve onaylayan aynı adresi açar).
  const staffHref = (n: Notification): string | null => {
    const d = n.data ?? {};
    if (str(d, 'leaveId')) return `/leave/${str(d, 'leaveId')}`;
    if (str(d, 'advanceId')) return `/advances/${str(d, 'advanceId')}`;
    if (str(d, 'expenseId')) return `/expenses/${str(d, 'expenseId')}`;
    if (str(d, 'assignmentId')) return `/asset-assignments/${str(d, 'assignmentId')}`;
    switch (n.type) {
      case 'attendance.correction_requested':
      case 'attendance.estimated_pending':
        return '/staff/approvals';
      case 'attendance.forgot_checkout':
      case 'attendance.auto_check_out':
        return '/';
      case 'attendance.month_unlocked':
        return '/me/timesheet';
      case 'staff.documents_expiring':
        return can('staff.read') ? '/staff' : '/me/documents';
      // Denetim 24.12.2026: ayrılan personelden kalan işler (ofise: sahipsiz kalanlar; devralana: kendi işleri).
      case 'staff.handover_unowned':
        return can('fault.read') ? '/faults' : null;
      case 'staff.handover_received':
        return can('fault.read') ? '/faults' : '/field';
      case 'asset.expiring':
        return '/staff/assets';
      case 'asset.signature_pending':
        return '/me/assets';
      case 'advance.deductions_due':
        return '/staff/advances';
      case 'expense.pending_digest':
      case 'leave.oncall_unresolved':
        return '/staff/approvals';
      case 'leave.accrued':
        return '/me/leave';
      case 'maintenance.reassigned':
        return can('maintenance.read') ? '/maintenance' : '/field';
      default:
        return null;
    }
  };
  // Aşama 9: toplu etiket bildirimleri listeye (durum süzgeciyle), kayda bağlı olanlar kaydın sayfasına gider.
  const inspectionHref = (n: Notification): string | null => {
    if (!n.type.startsWith('inspection.')) return null;
    const office = can('inspection.manage') || can('inspection.read');
    switch (n.type) {
      case 'inspection.label_due':
        return '/inspections?labelStatus=DUE_SOON';
      case 'inspection.weekly_expired':
        return '/inspections?labelStatus=EXPIRED';
      case 'inspection.follow_up_suggested':
        return '/inspections?followUp=true';
      case 'inspection.appointment_assigned':
      case 'inspection.appointment_reminder':
        return can('inspection.manage') ? '/inspections?tab=appointments' : '/field/inspections';
      case 'inspection.no_result':
        return '/inspections?tab=appointments';
      default:
        return n.data?.inspectionId && office ? `/inspections/${String(n.data.inspectionId)}` : '/inspections';
    }
  };
  // Ar-Ge tur 7: stok bildirimleri ("Stok eksiye düştü" vb.) tek malzemede malzemenin, birden çokta deponun sayfasına;
  // depo yoksa hareketin sayfasına gider. Stok listesini görmeyen kişide bağlantı yok (sayfa açılmazdı).
  const stockHref = (n: Notification): string | null => {
    if (!n.type.startsWith('stock.') || !can('stock.read')) return null;
    const d = n.data ?? {};
    const items = Array.isArray(d.items) ? (d.items as { materialId?: unknown }[]) : [];
    const materials = [...new Set(items.map((i) => i?.materialId).filter((x): x is string => typeof x === 'string'))];
    if (materials.length === 1) return `/stock/materials/${materials[0]}`;
    if (str(d, 'materialId')) return `/stock/materials/${str(d, 'materialId')}`;
    if (str(d, 'depotId')) return `/stock/depots/${str(d, 'depotId')}`;
    if (str(d, 'movementId')) return `/stock/movements/${str(d, 'movementId')}`;
    return '/stock/materials';
  };
  const otherHref = (n: Notification): string | null => {
    const d = n.data ?? {};
    // 22.12.2026: müşteri mesajı bildirimleri konuşmanın panel ekranını açar (müşteriye gidenler data.url taşır).
    if (n.type.startsWith('conversation.') && str(d, 'conversationId')) return `/customer-messages/${str(d, 'conversationId')}`;
    if (n.type === 'portal.pending') return can('portal.manage') ? '/portal-users' : '/portal/approvals';
    if (str(d, 'workOrderId')) return can('workorder.read') ? `/work-orders/${str(d, 'workOrderId')}` : `/field/work-orders/${str(d, 'workOrderId')}`;
    if (str(d, 'faultId')) return can('fault.read') ? `/faults/${str(d, 'faultId')}` : `/field/faults/${str(d, 'faultId')}`;
    if (str(d, 'quoteId')) return `/quotes/${str(d, 'quoteId')}`;
    if (str(d, 'contractId')) return `/contracts/${str(d, 'contractId')}`;
    return null;
  };
  const href = (n: Notification) => urlHref(n) ?? partRequestHref(n) ?? inspectionHref(n) ?? stockHref(n) ?? staffHref(n) ?? otherHref(n);
  return { title, href };
}

/** Bildirim satırları (zil ve "Tüm bildirimler" sayfası). Satıra dokununca birleşen bildirimlerin hepsi okundu sayılır. */
export function NotificationItems({ items, onNavigate, className }: { items: NotificationGroup[]; onNavigate?: () => void; className?: string }) {
  const t = useTranslations('notifications');
  const d = useDate();
  const qc = useQueryClient();
  const { title, href } = useNotificationView();
  // Son 24 saat "12 dk önce" gibi, daha eskisi tarih-saat olarak yazılır.
  const when = (iso: string) => {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
    if (min < 1) return t('justNow');
    if (min < 60) return t('minutesAgo', { count: min });
    if (min < 24 * 60) return t('hoursAgo', { count: Math.floor(min / 60) });
    return d.dateTime(iso);
  };
  // Bağlantısı olmayan bildirime dokununca da okundu sayılır (tek tek okundu yapmanın yolu dokunmak).
  const markRead = (n: NotificationGroup) => {
    if (n.readAt) return;
    void Promise.all(n.ids.map((id) => post(`/notifications/${id}/read`))).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
  };
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {items.map((n) => {
        const trapped = n.type === 'fault.trapped';
        const Icon = notificationIcon(n.type);
        const body = (
          <span className="flex gap-3">
            <span
              aria-hidden
              className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4', trapped ? 'bg-danger text-white' : n.readAt ? 'bg-canvas text-muted' : 'bg-brand-soft text-brand')}
            >
              <Icon />
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn('block text-sm', n.readAt ? 'text-ink/80' : 'font-medium', trapped && 'font-semibold text-danger')}>
                {title(n)}
                {n.count > 1 && (
                  <span className="ms-1.5 inline-flex rounded-full bg-canvas px-1.5 text-xs font-semibold text-muted tabular-nums ring-1 ring-line">
                    <span aria-hidden>{t('repeated', { count: n.count })}</span>
                    <span className="sr-only">{t('repeatedLabel', { count: n.count })}</span>
                  </span>
                )}
              </span>
              {n.body && <span className="mt-0.5 block text-sm text-muted">{n.body}</span>}
              <span className="mt-1 block text-xs text-muted">{when(n.createdAt)}</span>
            </span>
            {!n.readAt && <span aria-label={t('unread')} className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />}
          </span>
        );
        const to = href(n);
        return (
          <li key={n.id} className={cn(!n.readAt && (n.type === 'fault.trapped' || n.type === 'fault.parts_requested') && 'bg-danger-soft')}>
            {to ? (
              <Link
                href={to}
                onClick={() => {
                  markRead(n);
                  onNavigate?.();
                }}
                className="block px-4 py-3 hover:bg-canvas"
              >
                {body}
              </Link>
            ) : (
              <button type="button" onClick={() => markRead(n)} className={cn('block w-full px-4 py-3 text-start', !n.readAt && 'hover:bg-canvas')}>
                {body}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
