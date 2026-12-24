'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { passwordResetConfirmSchema, passwordResetRequestSchema } from '@artlift/shared';
import { ArrowLeft, Mail, MessageSquareText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { AuthShell } from '@/components/auth-shell';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { displayPhone } from '@/lib/format';

type RequestInput = z.input<typeof passwordResetRequestSchema>;
type ConfirmInput = z.input<typeof passwordResetConfirmSchema>;

export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const [phone, setPhone] = useState<string | null>(null);
  // Aşama 11: e-postası kayıtlı kişi SMS kodu yerine e-postayla sıfırlama bağlantısı da isteyebilir.
  const [emailSent, setEmailSent] = useState(false);
  const [via, setVia] = useState<'sms' | 'email' | null>(null);

  const req = useForm<RequestInput>({ resolver: zodResolver(passwordResetRequestSchema), defaultValues: { phone: '' } });
  const conf = useForm<ConfirmInput>({ resolver: zodResolver(passwordResetConfirmSchema) });
  // Portala eklenen kişinin SMS bağlantısı (?phone=) numarayı dolu getirir (20.12.2026).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('phone');
    if (p) req.setValue('phone', displayPhone(p));
  }, [req]);
  const reqErr = useApplyServerError(req.setError);
  const confErr = useApplyServerError(conf.setError);

  const sendEmail = req.handleSubmit(async (v) => {
    setVia('email');
    try {
      await post('/auth/password-reset/email', v);
      setEmailSent(true);
    } catch (e) {
      reqErr(e);
    } finally {
      setVia(null);
    }
  });

  const sendCode = req.handleSubmit(async (v) => {
    setVia('sms');
    try {
      await post('/auth/password-reset/request', v);
      setPhone(v.phone);
      conf.reset({ phone: v.phone, code: '', newPassword: '' });
    } catch (e) {
      reqErr(e);
    } finally {
      setVia(null);
    }
  });

  const confirm = conf.handleSubmit(async (v) => {
    try {
      await post('/auth/password-reset/confirm', v);
      toast.success(t('resetDone'));
      router.replace('/login');
    } catch (e) {
      confErr(e);
    }
  });

  const back = (
    <Link href="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('backToLogin')}
    </Link>
  );

  if (emailSent) {
    return (
      <AuthShell title={t('emailSentTitle')} subtitle={t('emailSentSubtitle')}>
        <Alert tone="brand">{t('emailSentInfo')}</Alert>
        <button type="button" className="mt-4 tap-44 text-sm font-medium text-brand hover:underline" onClick={() => setEmailSent(false)}>
          {t('tryAgain')}
        </button>
        <div>{back}</div>
      </AuthShell>
    );
  }

  if (!phone) {
    return (
      <AuthShell title={t('forgotTitle')} subtitle={t('forgotSubtitle')}>
        <form onSubmit={sendCode} noValidate className="flex flex-col gap-4">
          <Field label={t('phone')} error={req.formState.errors.phone?.message}>
            {(id, d) => (
              <Input id={id} aria-describedby={d} aria-invalid={!!req.formState.errors.phone} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" className="text-start rtl:text-end" placeholder="05XX XXX XX XX" autoFocus {...req.register('phone')} />
            )}
          </Field>
          <Button type="submit" loading={via === 'sms'} disabled={!!via} className="h-12">
            <MessageSquareText className="size-4" aria-hidden />
            {t('sendCode')}
          </Button>
          <Button variant="secondary" loading={via === 'email'} disabled={!!via} className="h-12" onClick={() => void sendEmail()}>
            <Mail className="size-4" aria-hidden />
            {t('sendEmailLink')}
          </Button>
          <p className="text-[0.8125rem] text-muted">{t('emailOptionHint')}</p>
        </form>
        {back}
      </AuthShell>
    );
  }

  const e = conf.formState.errors;
  // ekran-portal-21: yeni şifre alanı kod yazılınca çıkar; kod gelmeden şifre sormak kafa karıştırıyordu.
  const codeReady = /^\d{6}$/.test((conf.watch('code') ?? '').trim());
  return (
    <AuthShell title={t('enterCodeTitle')} subtitle={t('enterCodeSubtitle')}>
      <form onSubmit={confirm} noValidate className="flex flex-col gap-4">
        <Alert tone="brand">{t('codeSentInfo')}</Alert>
        <Field label={t('smsCode')} error={e.code?.message}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} aria-invalid={!!e.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" className="tracking-[0.4em]" autoFocus {...conf.register('code')} />
          )}
        </Field>
        {codeReady ? (
          <>
            <Field label={t('newPassword')} error={e.newPassword?.message} hint={t('passwordRules')}>
              {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.newPassword} autoComplete="new-password" {...conf.register('newPassword')} />}
            </Field>
            <Button type="submit" loading={conf.formState.isSubmitting} className="h-12">
              {t('resetPassword')}
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted" data-testid="code-first">
            {t('codeFirstHint')}
          </p>
        )}
        <button type="button" className="tap-44 text-sm font-medium text-brand hover:underline" onClick={() => setPhone(null)}>
          {t('resendCode')}
        </button>
      </form>
      {back}
    </AuthShell>
  );
}
