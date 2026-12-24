'use client';
import { useQueryClient } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, goToLogin, post, setSessionExpiredHandler } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { meQueryKey } from '@/lib/session';
import type { Me } from '@/lib/types';
import { allowLeave, hasUnsaved } from '@/lib/unsaved';

/**
 * Oturum düştüğünde ekranda yazılmakta olan form varsa (hiz-erisilebilirlik-12) giriş sayfasına atılmaz: bu pencere
 * açılır, kişi şifresini yazar ve form olduğu gibi kalır. Form yoksa eski davranış sürer (giriş sayfası).
 * Giriş yalnız aynı kişi (ekrandaki telefon numarası) için yapılır; başka biri girecekse "Giriş sayfasına git".
 */
export function SessionExpiredDialog() {
  const t = useTranslations('auth');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const formId = useId();
  const [phone, setPhone] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      const me = qc.getQueryData<Me>(meQueryKey);
      if (!me || !hasUnsaved()) return false;
      setPhone(me.user.phone);
      return true;
    });
    return () => setSessionExpiredHandler(null);
  }, [qc]);

  const leave = () => {
    // Kişi bilerek çıkıyor: "kaydedilmemiş değişiklik" sorusu ikinci kez sorulmaz.
    allowLeave();
    goToLogin();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!phone || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ mustChangePassword: boolean }>('/auth/login', { phone, password, ...(needTotp && totp ? { totp } : {}) });
      if (res.mustChangePassword) return leave();
      setPhone(null);
      setPassword('');
      setTotp('');
      setNeedTotp(false);
      // Oturum yokken hata almış sorgular yeniden çekilir; form alanlarına dokunulmaz.
      void qc.invalidateQueries();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOTP_REQUIRED') setNeedTotp(true);
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={phone !== null}
      onOpenChange={() => undefined}
      dismissible={false}
      icon={<LockKeyhole />}
      title={t('sessionExpiredTitle')}
      description={t('sessionExpiredText')}
      footer={
        <>
          <Button variant="ghost" onClick={leave}>
            {t('sessionExpiredLeave')}
          </Button>
          <Button type="submit" form={formId} loading={busy} disabled={!password}>
            {t('login')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="session-expired-form">
        {error && <Alert>{error}</Alert>}
        <Field label={t('phone')}>{(id) => <Input id={id} value={phone ?? ''} readOnly dir="ltr" autoComplete="username" />}</Field>
        <Field label={t('password')}>
          {(id) => <PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />}
        </Field>
        {needTotp && (
          <Field label={t('totpCode')} hint={t('totpHint')}>
            {(id) => <Input id={id} value={totp} onChange={(e) => setTotp(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" autoFocus />}
          </Field>
        )}
      </form>
    </Dialog>
  );
}
