'use client';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlert, UserX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input } from '@/components/ui/field';
import { Alert, Card, CardHeader, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import type { DeletionPreview, DeletionResult } from '@/lib/account-deletion';
import { useErrorText } from '@/lib/errors';

export const deletionPreviewKey = ['me', 'delete-account'] as const;

/**
 * Aşama 14 (mimari M.6): "Hesabımı sil". Müşteri tarafı kişide ad, telefon ve e-posta hemen anonimleştirilir
 * (geri alınamaz); personelde yalnız silme talebi açılır. Şifre (ve açıksa iki adımlı kod) ile onaylanır.
 * Profil sayfası ve herkese açık /hesap-silme sayfası aynı kartı kullanır.
 */
export function DeleteAccountCard({ totpEnabled }: { totpEnabled: boolean }) {
  const t = useTranslations('accountDeletion.self');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const preview = useQuery({ queryKey: deletionPreviewKey, queryFn: () => api<DeletionPreview>('/me/delete-account') });
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState<{ password?: string; totp?: string }>({});
  const [error, setError] = useState<string | null>(null);

  const p = preview.data;
  const anonymize = p?.mode === 'ANONYMIZE';
  const requestOpen = !!p?.warnings.includes('REQUEST_OPEN');
  const valid = !!password && (!totpEnabled || /^\d{6}$/.test(totp)) && (!anonymize || understood);

  const reset = () => {
    setPassword('');
    setTotp('');
    setUnderstood(false);
    setFieldErr({});
    setError(null);
  };

  const submit = async () => {
    setBusy(true);
    setFieldErr({});
    setError(null);
    try {
      const res = await post<DeletionResult>('/me/delete-account', { password, ...(totpEnabled ? { totp } : {}), source: 'WEB' });
      if (res.mode === 'ANONYMIZE') {
        // Oturumlar sunucuda kapandı. Hemen tam sayfa geçişi: bellek (önbellek) de böylece temizlenir; önbelleği
        // burada silmek açık sorguları yeniden çalıştırır ve 401 ile giriş ekranına yönlendirirdi.
        window.location.replace('/hesap-silme?deleted=1');
        return;
      }
      toast.success(t(res.alreadyOpen ? 'requestAlreadyOpen' : 'requestSent'));
      setOpen(false);
      reset();
      void preview.refetch();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) {
        // Field hata metnini çeviri anahtarı olarak alır (errors.*).
        setFieldErr({ password: e.body.fields.password, totp: e.body.fields.totp });
      } else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id="delete-account" className="border-danger/30">
      <CardHeader icon={<UserX />} title={t('title')} description={p ? t(anonymize ? 'cardText.ANONYMIZE' : 'cardText.REQUEST') : undefined} />
      <div className="flex flex-col gap-3 p-5">
        {!p ? (
          <Skeleton className="h-10" />
        ) : requestOpen ? (
          <Alert tone="brand">{t('requestPending')}</Alert>
        ) : (
          <Button variant="danger" size="touch" className="w-full text-base sm:w-auto sm:self-start sm:text-sm" onClick={() => setOpen(true)}>
            <UserX className="size-4" aria-hidden />
            {t(anonymize ? 'button.ANONYMIZE' : 'button.REQUEST')}
          </Button>
        )}
      </div>

      {p && (
        <Dialog
          open={open}
          onOpenChange={(o) => {
            if (busy) return;
            setOpen(o);
            if (!o) reset();
          }}
          tone="danger"
          icon={<TriangleAlert />}
          title={t(anonymize ? 'dialogTitle.ANONYMIZE' : 'dialogTitle.REQUEST')}
          description={t(anonymize ? 'dialogText.ANONYMIZE' : 'dialogText.REQUEST')}
          footer={
            <>
              <Button variant="secondary" onClick={() => (setOpen(false), reset())} disabled={busy}>
                {tc('cancel')}
              </Button>
              <Button variant="danger" loading={busy} disabled={!valid} onClick={() => void submit()}>
                {t(anonymize ? 'confirm.ANONYMIZE' : 'confirm.REQUEST')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            {p.warnings.includes('LAST_MANAGER') && <Alert tone="danger">{t('lastManager', { count: p.buildingCount })}</Alert>}
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg border border-line p-3">
                <p className="font-medium">{t('whatGoes')}</p>
                <p className="mt-1 text-muted">{t(anonymize ? 'goes.ANONYMIZE' : 'goes.REQUEST')}</p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="font-medium">{t('whatStays')}</p>
                <p className="mt-1 text-muted">{t(anonymize ? 'stays.ANONYMIZE' : 'stays.REQUEST')}</p>
              </div>
            </div>
            <Field label={t('password')} error={fieldErr.password}>
              {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!fieldErr.password} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
            </Field>
            {totpEnabled && (
              <Field label={t('totp')} error={fieldErr.totp}>
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    aria-invalid={!!fieldErr.totp}
                    value={totp}
                    onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    dir="ltr"
                    className="text-center tracking-[0.4em]"
                  />
                )}
              </Field>
            )}
            {anonymize && <Checkbox label={t('understood')} checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />}
            {error && <Alert>{error}</Alert>}
          </div>
        </Dialog>
      )}
    </Card>
  );
}
