'use client';
import { CloudOff, RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ApiError } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { ReactNode } from 'react';
import { Button } from './button';

/**
 * Liste/ayrıntı yüklenemediğinde gösterilen açık hata kutusu (saha taraması 19.12, hata 10):
 * sunucu hata verince "kayıt yok" yazmak yerine sorunu söyler ve "Tekrar dene" sunar.
 * `compact`: eldeki eski liste ekranda kalırken üstte çıkan ince şerit (arka plan yenilemesi başarısız).
 */
export function LoadError({
  error,
  onRetry,
  retrying,
  compact,
  detail: forDetail,
}: {
  error: unknown;
  onRetry: () => void;
  retrying?: boolean;
  compact?: boolean;
  /** Ayrıntı sayfasında başlık "Kayıt yüklenemedi" olur. */
  detail?: boolean;
}) {
  const t = useTranslations('common.loadError');
  const text = useErrorText();
  // Bağlantı yoksa "internetinizi kontrol edin"; sunucu hatasında sunucunun kendi mesajı.
  const detail = error instanceof ApiError && error.status !== 0 ? text(error) : t('network');
  if (compact)
    return (
      <div role="alert" data-testid="load-error" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-danger/20 bg-danger-soft px-4 py-2.5 text-sm text-danger">
        <CloudOff className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{t('stale')}</span>
        <Button size="sm" variant="secondary" loading={retrying} onClick={onRetry}>
          <RotateCw className="size-3.5" aria-hidden />
          {t('retry')}
        </Button>
      </div>
    );
  return (
    <div role="alert" data-testid="load-error" className="flex flex-col items-center px-6 py-12 text-center">
      <span aria-hidden className="mb-4 flex size-12 items-center justify-center rounded-xl bg-danger-soft text-danger ring-1 ring-danger/20">
        <CloudOff className="size-6" />
      </span>
      <p className="text-[15px] font-semibold text-danger">{forDetail ? t('detailTitle') : t('title')}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{detail}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{t('hint')}</p>
      <Button className="mt-4" variant="secondary" loading={retrying} onClick={onRetry}>
        <RotateCw className="size-4" aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}

type PendingQuery = { data: unknown; isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown; fetchStatus?: string };

/**
 * Kutu içi bekleme (denetim 24.12, web-kod-09): veri gelene kadar `children` (iskelet) gösterilir; sorgulardan biri
 * hata verip hiç veri alamadıysa iskelet sonsuza dek kalmaz, kısa "Bilgi yüklenemedi – Tekrar dene" satırı çıkar.
 */
export function QueryPending({ queries, children }: { queries: (PendingQuery | false | null | undefined)[]; children: ReactNode }) {
  const t = useTranslations('common.loadError');
  const list = queries.filter((q): q is PendingQuery => !!q);
  const failed = list.filter((q) => q.isError && q.data === undefined);
  if (!failed.length || failed.some((q) => q.isFetching)) return <>{children}</>;
  return (
    <div role="alert" data-testid="load-error-inline" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4 text-sm text-danger">
      <CloudOff className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t('short')}</span>
      <Button size="sm" variant="secondary" onClick={() => failed.forEach((q) => void q.refetch())}>
        <RotateCw className="size-3.5" aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}
