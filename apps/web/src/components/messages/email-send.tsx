'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { SendResult } from '@/lib/messages';

/**
 * "E-postayla gönder" (ekstre, teklif): onay penceresi → sunucu PDF ekli e-postayı sıraya alır.
 * Adres sunucuda seçilir (bina yöneticisi, yoksa carinin e-postası); atlanırsa sebebi gösterilir.
 */
export function EmailSendButton({
  path,
  body,
  title,
  description,
  size,
  className,
  children,
}: {
  path: string;
  body?: unknown;
  title: ReactNode;
  description: ReactNode;
  size?: 'sm' | 'md';
  className?: string;
  children?: ReactNode;
}) {
  const t = useTranslations('messages.emailSend');
  const ts = useTranslations('messages');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await post<SendResult>(path, body ?? {});
      if (r.status === 'SKIPPED' || !r.id) toast.warning(t('skipped', { reason: r.skipReason && ts.has(`skip.${r.skipReason}`) ? ts(`skip.${r.skipReason}`) : '—' }));
      else toast.success(t('queued', { to: r.to }));
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['messages'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="secondary" size={size} className={className} onClick={() => setOpen(true)}>
        <Mail className="size-4" aria-hidden />
        {children ?? t('button')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => !busy && setOpen(o)}
        title={title}
        description={description}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
              {t('cancel')}
            </Button>
            <Button loading={busy} onClick={() => void send()}>
              <Mail className="size-4" aria-hidden />
              {t('send')}
            </Button>
          </>
        }
      />
    </>
  );
}
