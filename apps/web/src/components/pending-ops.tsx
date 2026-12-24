'use client';
import { useQueryClient } from '@tanstack/react-query';
import { CloudAlert, CloudUpload, ChevronRight, WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { useOffline } from '@/lib/offline';
import { flushAllPending, pendingOps, usePendingOps, type PendingFlush } from '@/lib/pending-ops';

export const PENDING_PATH = '/pending';
/** Bekleyen varken kendiliğinden yeniden deneme aralığı. */
const RETRY_MS = 45_000;

/** Gönderim sonucunu ekrana yansıtır: ilgili listeleri tazeler, kısa bildirim gösterir. */
export function usePendingReport() {
  const t = useTranslations('pendingOps');
  const qc = useQueryClient();
  const router = useRouter();
  return useCallback(
    (r: PendingFlush) => {
      for (const key of r.invalidate) void qc.invalidateQueries({ queryKey: [key] });
      if (r.sent) toast.success(t('sent', { count: r.sent }));
      if (r.rejected) toast.error(t('rejected', { count: r.rejected }), { action: { label: t('noticeOpen'), onClick: () => router.push(PENDING_PATH) } });
    },
    [t, qc, router],
  );
}

/**
 * Kendiliğinden gönderim (panel kabuğunda tek yerde): sayfa açılınca, internet gelince, sekme öne gelince ve bekleyen
 * varken 45 saniyede bir bütün kuyrukları gönderir. Tur kilitlidir; sayfaların kendi gönderimleriyle çakışmaz.
 */
export function PendingSync() {
  const report = usePendingReport();
  const hasWaiting = usePendingOps().some((o) => o.status === 'waiting');
  const run = useCallback(async () => {
    // Telefon çevrimdışıyken denemek boşunadır (her sayfa açılışında boş istek); internet gelince "online" olayı tetikler.
    if (navigator.onLine === false || !pendingOps().some((o) => o.status === 'waiting')) return;
    report(await flushAllPending());
  }, [report]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run();
    };
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [run]);
  useEffect(() => {
    if (!hasWaiting) return;
    void run();
    const id = setInterval(() => {
      if (navigator.onLine !== false && document.visibilityState === 'visible') void run();
    }, RETRY_MS);
    return () => clearInterval(id);
  }, [hasWaiting, run]);
  return null;
}

/**
 * Her sayfanın üstündeki tek ince şerit: internet yokken "kayıtlar telefonda saklanıyor", bekleyen/gönderilemeyen
 * kayıt varken sayısı. Dokununca "Bekleyen işlemler" açılır.
 */
export function PendingNotice() {
  const t = useTranslations('pendingOps');
  const to = useTranslations('offline');
  const pathname = usePathname();
  const ops = usePendingOps();
  const offline = useOffline();
  if ((!ops.length && !offline) || pathname === PENDING_PATH) return null;
  const failed = ops.filter((o) => o.status === 'failed').length;
  const waiting = ops.length - failed;
  const Icon = failed ? CloudAlert : offline ? WifiOff : CloudUpload;
  const text = [offline ? to('banner') : '', failed ? t('noticeFailed', { count: failed }) : '', waiting ? t('notice', { count: waiting }) : ''].filter(Boolean).join(' · ');
  return (
    <Link
      href={PENDING_PATH}
      data-testid="pending-notice"
      data-offline={offline ? '1' : undefined}
      className={cn(
        'mb-3 flex min-h-11 items-center gap-2.5 rounded-lg border px-3.5 py-2 text-sm font-medium print:hidden',
        failed ? 'border-danger/25 bg-danger-soft text-danger' : 'border-warning/25 bg-warning-soft text-warning',
      )}
    >
      <Icon className="size-4.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      <span className="inline-flex shrink-0 items-center gap-0.5 text-[0.8125rem]">
        {t('noticeOpen')}
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
      </span>
    </Link>
  );
}
