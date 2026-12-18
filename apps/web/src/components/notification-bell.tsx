'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, ClipboardCheck, FilePenLine, FileText, HardHat, Package, Siren, UserCheck, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Popover } from 'radix-ui';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/** Bildirim türünün ilk parçasına göre ikon (fault.new → fault). */
const TYPE_ICON: Record<string, LucideIcon> = {
  fault: Siren,
  workorder: HardHat,
  inspection: ClipboardCheck,
  quote: FileText,
  contract: FilePenLine,
  stock: Package,
  portal: UserCheck,
  account: Wallet,
};

type Notification = { id: string; type: string; title: string; body: string; data: Record<string, string | number | boolean>; readAt: string | null; createdAt: string };

export function NotificationBell() {
  const t = useTranslations('notifications');
  const tAll = useTranslations();
  const can = useCan();
  const d = useDate();
  const day = useDay();
  // Veride takvim günleri "2026-12-16" olarak saklanır; metinde kullanıcının dilinde gösterilir ("16 Ara 2026").
  const params = (data: Notification['data']) =>
    Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [k, typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : typeof v === 'number' ? v : String(v)]));
  // Başlık çeviri anahtarı olabilir (notifications.fault.new); değişkenler bildirimin verisinden gelir.
  const title = (n: Notification) => (tAll.has(n.title) ? tAll(n.title, params(n.data)) : n.title);
  // Bildirimin kendi adresi (data.url) her zaman önce gelir: müşteri bildirimlerinde sunucu yalnız portal adresi
  // döndürür (kayıt kimlikleri yanıtta yoktur). Kullanıcı denemesi: müşteri zile dokununca personel sayfası açılıp
  // "yetkiniz yok" diyordu. Yalnız site içi adres kabul edilir ("//başka-site" gibi dış adresler değil).
  const urlHref = (n: Notification): string | null => {
    const u = n.data?.url;
    return typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\') ? u : null;
  };
  const href = (n: Notification) => urlHref(n) ?? partRequestHref(n) ?? inspectionHref(n) ?? staffHref(n) ?? otherHref(n);
  // Ek istekler 1: acil parça talebi bildirimleri ofiste talep ekranına, teknisyende arızanın saha ekranına gider.
  const partRequestHref = (n: Notification): string | null => {
    const d = n.data ?? {};
    if (typeof d.partRequestId !== 'string') return null;
    const toTech = n.type === 'fault.parts_approved' || n.type === 'fault.parts_rejected';
    if (!toTech && can('quote.create')) return `/part-requests/${d.partRequestId}`;
    if (typeof d.faultId === 'string') return can('fault.claim') && toTech ? `/field/faults/${d.faultId}` : can('fault.read') ? `/faults/${d.faultId}` : `/field/faults/${d.faultId}`;
    return null;
  };
  // Aşama 12: personel bildirimleri kaydın kendi sayfasına (çalışan ve onaylayan aynı adresi açar).
  const staffHref = (n: Notification): string | null => {
    const d = n.data ?? {};
    if (typeof d.leaveId === 'string') return `/leave/${d.leaveId}`;
    if (typeof d.advanceId === 'string') return `/advances/${d.advanceId}`;
    if (typeof d.expenseId === 'string') return `/expenses/${d.expenseId}`;
    if (typeof d.assignmentId === 'string') return `/asset-assignments/${d.assignmentId}`;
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
        return n.data?.inspectionId && office ? `/inspections/${n.data.inspectionId}` : '/inspections';
    }
  };
  const otherHref = (n: Notification) =>
    n.type === 'portal.pending'
      ? can('portal.manage')
        ? '/portal-users'
        : '/portal/approvals'
      : n.data?.workOrderId
        ? can('workorder.read')
          ? `/work-orders/${n.data.workOrderId}`
          : `/field/work-orders/${n.data.workOrderId}`
        : n.data?.faultId
          ? can('fault.read')
            ? `/faults/${n.data.faultId}`
            : `/field/faults/${n.data.faultId}`
          : n.data?.quoteId
            ? `/quotes/${n.data.quoteId}`
            : n.data?.contractId
              ? `/contracts/${n.data.contractId}`
              : null;
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 30_000,
  });
  const readAll = useMutation({
    mutationFn: () => post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.unread ?? 0;
  // Son 24 saat "12 dk önce" gibi, daha eskisi tarih-saat olarak yazılır.
  const when = (iso: string) => {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
    if (min < 1) return t('justNow');
    if (min < 60) return t('minutesAgo', { count: min });
    if (min < 24 * 60) return t('hoursAgo', { count: Math.floor(min / 60) });
    return d.dateTime(iso);
  };

  return (
    <Popover.Root>
      <Popover.Trigger
        className="relative inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
        aria-label={unread ? t('triggerUnread', { count: unread }) : t('trigger')}
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute end-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-4 font-semibold text-white ring-2 ring-surface">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold">
              {t('title')}
              {unread > 0 && <span className="rounded-full bg-brand-soft px-1.5 text-xs font-semibold text-brand">{t('unreadCount', { count: unread })}</span>}
            </p>
            {unread > 0 && (
              <button className="text-xs font-medium text-brand hover:underline" onClick={() => readAll.mutate()}>
                {t('markAllRead')}
              </button>
            )}
          </div>
          {data?.items.length ? (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {data.items.map((n) => (
                <li key={n.id} className={cn(!n.readAt && (n.type === 'fault.trapped' || n.type === 'fault.parts_requested') && 'bg-danger-soft')}>
                  {(() => {
                    const trapped = n.type === 'fault.trapped';
                    const Icon = TYPE_ICON[n.type.split('.')[0] ?? ''] ?? Bell;
                    const body = (
                      <span className="flex gap-3">
                        <span
                          aria-hidden
                          className={cn(
                            'flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4',
                            trapped ? 'bg-danger text-white' : n.readAt ? 'bg-canvas text-muted' : 'bg-brand-soft text-brand',
                          )}
                        >
                          <Icon />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={cn('block text-sm', n.readAt ? 'text-ink/80' : 'font-medium', trapped && 'font-semibold text-danger')}>{title(n)}</span>
                          {n.body && <span className="mt-0.5 block text-sm text-muted">{n.body}</span>}
                          <span className="mt-1 block text-xs text-muted">{when(n.createdAt)}</span>
                        </span>
                        {!n.readAt && <span aria-label={t('unread')} className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />}
                      </span>
                    );
                    const to = href(n);
                    return to ? (
                      <Link href={to} onClick={() => void post(`/notifications/${n.id}/read`).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }))} className="block px-4 py-3 hover:bg-canvas">
                        {body}
                      </Link>
                    ) : (
                      <div className="px-4 py-3">{body}</div>
                    );
                  })()}
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-canvas text-muted">
                <BellOff className="size-5" />
              </span>
              <p className="text-sm font-medium">{t('empty')}</p>
              <p className="text-xs text-muted">{t('emptyHint')}</p>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
