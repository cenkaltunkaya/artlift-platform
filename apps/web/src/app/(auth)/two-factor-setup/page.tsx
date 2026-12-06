'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { meQueryKey } from '@/lib/session';

/** Rolü gereği iki adımlı doğrulamayı açması gereken kullanıcı için zorunlu kurulum ekranı. */
export default function TwoFactorSetupPage() {
  const t = useTranslations('profile.twoFactor');
  const ta = useTranslations('auth');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    post<{ secret: string; uri: string }>('/me/2fa/setup').then(setSetup, (e) => setErr(errorText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await post('/me/2fa/enable', { code });
      await qc.invalidateQueries({ queryKey: meQueryKey });
      router.replace('/');
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={t('setupTitle')} subtitle={ta('twoFactorRequired')}>
      <form onSubmit={confirm} className="flex flex-col gap-5">
        <p className="text-sm text-muted">{t('setupText')}</p>
        <div className="flex justify-center">
          {setup ? (
            <div className="rounded-xl border border-line bg-white p-3">
              <QRCodeSVG value={setup.uri} size={176} />
            </div>
          ) : (
            <Skeleton className="size-50" />
          )}
        </div>
        {setup && (
          <p className="text-center text-xs text-muted">
            {t('manual')}{' '}
            <code dir="ltr" className="font-mono break-all text-ink select-all">
              {setup.secret}
            </code>
          </p>
        )}
        <Field label={t('code')} error={err ?? undefined}>
          {(id) => (
            <Input id={id} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.4em]" />
          )}
        </Field>
        <Button type="submit" loading={busy} disabled={code.length !== 6} className="h-11">
          {t('confirm')}
        </Button>
      </form>
    </AuthShell>
  );
}
