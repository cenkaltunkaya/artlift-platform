'use client';
import { useQuery } from '@tanstack/react-query';
import { MailCheck, MailX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button } from '@/components/ui/button';
import { Alert, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

type Info = { email: string; company: string; unsubscribed: boolean };

/**
 * E-postadaki "bu e-postaları almak istemiyorum" bağlantısı (oturumsuz). Önce kime ait olduğu gösterilir,
 * tek dokunuşla onaylanır (e-posta tarayıcılarının bağlantıyı önizlemesi aboneliği kendiliğinden kapatmasın).
 */
export default function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const t = useTranslations('unsubscribe');
  const errorText = useErrorText();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const info = useQuery({ queryKey: ['unsubscribe', token], queryFn: () => api<Info>(`/public/email/unsubscribe/${encodeURIComponent(token)}`), retry: false });

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await post(`/public/email/unsubscribe/${encodeURIComponent(token)}`);
      setDone(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (info.isLoading)
    return (
      <AuthShell title={t('title')}>
        <Skeleton className="h-24" />
      </AuthShell>
    );
  if (!info.data)
    return (
      <AuthShell title={t('invalidTitle')} subtitle={t('invalidText')}>
        <span />
      </AuthShell>
    );
  const i = info.data;
  if (done || i.unsubscribed)
    return (
      <AuthShell title={t('doneTitle')} subtitle={t('doneText', { company: i.company })}>
        <Alert tone="success">
          <span className="flex items-center gap-2">
            <MailCheck className="size-4 shrink-0" aria-hidden />
            <span>
              {t('doneInfo')} <span dir="ltr">{i.email}</span>
            </span>
          </span>
        </Alert>
        <p className="mt-4 text-sm text-muted">{t('undo', { company: i.company })}</p>
      </AuthShell>
    );
  return (
    <AuthShell title={t('title')} subtitle={t('subtitle', { company: i.company })}>
      <div className="flex flex-col gap-4">
        <p className="rounded-lg border border-line bg-canvas px-4 py-3 text-sm">
          {t('address')}{' '}
          <strong dir="ltr" className="font-semibold">
            {i.email}
          </strong>
        </p>
        <p className="text-sm text-muted">{t('explain')}</p>
        {error && <Alert>{error}</Alert>}
        <Button className="h-12 text-base" loading={busy} onClick={() => void confirm()}>
          <MailX className="size-5" aria-hidden />
          {t('confirm')}
        </Button>
      </div>
    </AuthShell>
  );
}
