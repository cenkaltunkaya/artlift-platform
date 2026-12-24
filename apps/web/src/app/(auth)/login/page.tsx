'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, safeNextPath, type LoginInput } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthShell } from '@/components/auth-shell';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { meQueryKey } from '@/lib/session';

/** Açık yönlendirme koruması: yalnız sitenin içindeki yol ("/\\kotu.site" gibi biçimler ana sayfaya döner). */
const safeNext = (v: string | null) => safeNextPath(v);

function LoginForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [needTotp, setNeedTotp] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { phone: '', password: '' } });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const res = await post<{ mustChangePassword: boolean }>('/auth/login', values);
      qc.removeQueries({ queryKey: meQueryKey });
      const next = safeNext(params.get('next'));
      router.replace(res.mustChangePassword ? `/change-password?next=${encodeURIComponent(next)}` : next);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'TOTP_REQUIRED') {
        setNeedTotp(true);
        return;
      }
      if (e instanceof ApiError && e.body.fields) {
        for (const [k, v] of Object.entries(e.body.fields)) form.setError(k as keyof LoginInput, { message: v });
        return;
      }
      setFormError(errorText(e));
    }
  });

  return (
    <AuthShell title={t('loginTitle')} subtitle={t('loginSubtitle')}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && <Alert>{formError}</Alert>}
        <Field label={t('phone')} error={errors.phone?.message}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!errors.phone}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="05XX XXX XX XX"
              dir="ltr"
              className="text-start rtl:text-end"
              autoFocus
              {...form.register('phone')}
            />
          )}
        </Field>
        <Field label={t('password')} error={errors.password?.message}>
          {(id, d) => (
            <PasswordInput id={id} aria-describedby={d} aria-invalid={!!errors.password} autoComplete="current-password" {...form.register('password')} />
          )}
        </Field>
        {needTotp && (
          <Field label={t('totpCode')} error={errors.totp?.message} hint={t('totpHint')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!errors.totp}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                dir="ltr"
                autoFocus
                className="tracking-[0.4em]"
                {...form.register('totp')}
              />
            )}
          </Field>
        )}
        <div className="-mt-1 flex justify-end">
          <Link href="/forgot-password" className="tap-44 text-sm font-medium text-brand hover:underline">
            {t('forgotPassword')}
          </Link>
        </div>
        <Button type="submit" loading={isSubmitting} className="mt-1 h-11">
          {t('login')}
        </Button>
        <p className="text-center text-sm text-muted">
          {t('noAccount')}{' '}
          <Link href="/register" className="font-medium text-brand hover:underline">
            {t('registerLink')}
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
