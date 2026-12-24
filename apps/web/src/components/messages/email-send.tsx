'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { SendResult } from '@/lib/messages';

/**
 * Denetim 24.12.2026 (urun-10): e-posta servisi kurulu değilken "E-postayla gönder" düğmeleri uyarır (e-posta karşıya
 * ulaşmaz). Durum bilinmiyorsa (yükleniyor / hata) uyarı gösterilmez.
 */
export function useEmailNotConfigured() {
  const q = useQuery({ queryKey: ['message-channels'], queryFn: () => api<{ email: { configured: boolean } }>('/message-channels'), staleTime: 10 * 60_000 });
  return q.data ? !q.data.email.configured : false;
}

export function EmailNotConfiguredAlert() {
  const t = useTranslations('messages.emailSend');
  return (
    <div data-testid="email-not-configured">
      <Alert tone="warning">{t('notConfigured')}</Alert>
    </div>
  );
}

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
  const notConfigured = useEmailNotConfigured();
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
            <Button loading={busy} disabled={notConfigured} onClick={() => void send()}>
              <Mail className="size-4" aria-hidden />
              {t('send')}
            </Button>
          </>
        }
      >
        {notConfigured && <EmailNotConfiguredAlert />}
      </Dialog>
    </>
  );
}
