'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { AuthShell } from '@/components/auth-shell';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { meQueryKey } from '@/lib/session';

const schema = changePasswordSchema
  .extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'errors.password_mismatch' });
type Input = z.input<typeof schema>;

function ChangePasswordForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const form = useForm<Input>({ resolver: zodResolver(schema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;

  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await post('/me/password', { currentPassword, newPassword });
      await qc.invalidateQueries({ queryKey: meQueryKey });
      // Rol 2FA gerektiriyorsa panel düzeni kurulum ekranına yönlendirir.
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    } catch (err) {
      apply(err);
    }
  });

  return (
    <AuthShell title={t('changeTitle')} subtitle={t('changeSubtitle')}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field label={t('currentPassword')} error={e.currentPassword?.message} hint={t('tempPasswordHint')}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.currentPassword} autoComplete="current-password" autoFocus {...form.register('currentPassword')} />}
        </Field>
        <Field label={t('newPassword')} error={e.newPassword?.message} hint={t('passwordRules')}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.newPassword} autoComplete="new-password" {...form.register('newPassword')} />}
        </Field>
        <Field label={t('confirmPassword')} error={e.confirm?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.confirm} autoComplete="new-password" {...form.register('confirm')} />}
        </Field>
        <Button type="submit" loading={form.formState.isSubmitting} className="mt-1 h-11">
          {t('savePassword')}
        </Button>
      </form>
    </AuthShell>
  );
}

export default function ChangePasswordPage() {
  return (
    <Suspense>
      <ChangePasswordForm />
    </Suspense>
  );
}
