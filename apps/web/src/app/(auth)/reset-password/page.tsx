'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { passwordSchema } from '@artlift/shared';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { AuthShell } from '@/components/auth-shell';
import { PasswordInput } from '@/components/password-input';
import { Button, LinkButton } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';

const schema = z
  .object({ newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'errors.password_mismatch' });
type Input = z.input<typeof schema>;

/** E-postadaki bağlantıyla şifre sıfırlama (tek kullanımlık, kısa süreli). */
function ResetPasswordForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [invalid, setInvalid] = useState(token.length < 20);
  const form = useForm<Input>({ resolver: zodResolver(schema), defaultValues: { newPassword: '', confirm: '' } });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;

  const onSubmit = form.handleSubmit(async ({ newPassword }) => {
    try {
      await post('/auth/password-reset/email/confirm', { token, newPassword });
      toast.success(t('resetDone'));
      router.replace('/login');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_LINK') setInvalid(true);
      else apply(err);
    }
  });

  if (invalid)
    return (
      <AuthShell title={t('resetLinkInvalidTitle')} subtitle={t('resetLinkInvalidText')}>
        <LinkButton href="/forgot-password" className="h-12 w-full">
          {t('requestNewLink')}
        </LinkButton>
        <Link href="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('backToLogin')}
        </Link>
      </AuthShell>
    );

  return (
    <AuthShell title={t('resetLinkTitle')} subtitle={t('resetLinkSubtitle')}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Alert tone="brand">{t('resetLinkInfo')}</Alert>
        <Field label={t('newPassword')} error={e.newPassword?.message} hint={t('passwordRules')}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.newPassword} autoComplete="new-password" autoFocus {...form.register('newPassword')} />}
        </Field>
        <Field label={t('confirmPassword')} error={e.confirm?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.confirm} autoComplete="new-password" {...form.register('confirm')} />}
        </Field>
        <Button type="submit" loading={form.formState.isSubmitting} className="mt-1 h-12">
          {t('resetPassword')}
        </Button>
      </form>
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
