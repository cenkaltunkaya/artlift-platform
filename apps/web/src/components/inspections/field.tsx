'use client';
import { useQueryClient } from '@tanstack/react-query';
import { CloudUpload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/misc';
import { flushRecordQueue, useRecordQueue } from '@/lib/inspections';

/**
 * Telefonda bekleyen denetim kayıtları: ekran açılınca ve çekim gelince kendiliğinden gönderilir;
 * "Şimdi gönder" ile elle de denenebilir.
 */
export function RecordSyncBanner() {
  const t = useTranslations('inspections.field');
  const qc = useQueryClient();
  const pending = useRecordQueue();
  const [busy, setBusy] = useState(false);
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
  if (!pending.length) return null;
  return (
    <Alert tone="warning">
      <span className="flex flex-col gap-2">
        <span className="flex items-center gap-2">
          <CloudUpload className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">{t('waiting', { count: pending.length })}</span>
        </span>
        <span className="text-[13px]">{pending.map((p) => p.label).join(' · ')}</span>
        <Button
          size="sm"
          variant="secondary"
          className="h-11 self-start"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const r = await flushRecordQueue();
            setBusy(false);
            if (r.sent) toast.success(t('sent', { count: r.sent }));
            else if (!r.failed) toast.warning(t('stillOffline'));
            void qc.invalidateQueries({ queryKey: ['inspections'] });
          }}
        >
          {t('sendNow')}
        </Button>
      </span>
    </Alert>
  );
}
