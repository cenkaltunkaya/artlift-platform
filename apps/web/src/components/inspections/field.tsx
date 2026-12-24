'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { flushRecordQueue } from '@/lib/inspections';

/**
 * Telefonda bekleyen denetim kayıtları: ekran açılınca ve çekim gelince kendiliğinden gönderilir;
 * "Şimdi gönder" ile elle de denenebilir.
 */
export function RecordSyncBanner() {
  const t = useTranslations('inspections.field');
  const qc = useQueryClient();
  useEffect(() => {
    const flush = async () => {
      const r = await flushRecordQueue();
      if (r.sent) toast.success(t('sent', { count: r.sent }));
      if (r.failed) toast.error(t('failed', { count: r.failed }));
      if (r.sent || r.failed) void qc.invalidateQueries({ queryKey: ['inspections'] });
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [qc, t]);
  // 24.12.2026: bekleyen sayısı sayfaların üstündeki ortak şeritte ve "Bekleyen işlemler"de görünür; buradaki ayrı bant kalktı.
  return null;
}
