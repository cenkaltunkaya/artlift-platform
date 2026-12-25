'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { changePasswordSchema, updateProfileSchema } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight, KeyRound, MonitorSmartphone, Shield, ShieldCheck, UserRound, Zap } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { DeleteAccountCard } from '@/components/delete-account';
import { LanguageCard } from '@/components/locale-switcher';
import { ThemeRow } from '@/components/theme-row';
import { ProfilePhoto } from '@/components/profile-photo';
import { useQuickCreate } from '@/components/quick-create';
import { LinkTile } from '@/components/ui/link-tile';
import { BackLink } from '@/components/registry/back-link';
import { PasswordInput } from '@/components/password-input';
import { SessionList } from '@/components/session-list';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
import { api, ApiError, del, patch, post } from '@/lib/api';
import { useApplyServerError, useErrorText } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { meQueryKey, useIsCustomer, useMe } from '@/lib/session';
import type { SessionRow } from '@/lib/types';

type ProfileValues = z.input<typeof updateProfileSchema>;
type ProfileOutput = z.output<typeof updateProfileSchema>;

function ProfileCard() {
  const t = useTranslations('profile');
  const ta = useTranslations('auth');
  const me = useMe();
  const customer = useIsCustomer();
  const qc = useQueryClient();
  const form = useForm<ProfileValues, unknown, ProfileOutput>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: { firstName: me.user.firstName, lastName: me.user.lastName, email: me.user.email ?? '' },
  });
  useUnsavedGuard(form.formState.isDirty);
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  // E-posta yeni bir adrese değişirken sunucu mevcut şifreyi ister (güvenlik incelemesi 22.12.2026).
  const emailNow = (form.watch('email') ?? '').trim().toLowerCase();
  const emailChanging = emailNow !== '' && emailNow !== (me.user.email ?? '').toLowerCase();
  const submit = form.handleSubmit(async ({ currentPassword, ...v }) => {
    try {
      await patch('/me', emailChanging ? { ...v, currentPassword } : v);
      await qc.invalidateQueries({ queryKey: meQueryKey });
      form.reset({ ...form.getValues(), currentPassword: '' });
      toast.success(t('saved'));
    } catch (err) {
      apply(err);
    }
  });
  return (
    <Card>
      <CardHeader icon={<UserRound />} title={t('infoTitle')} />
      <form onSubmit={submit} noValidate className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label={t('firstName')} error={e.firstName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.firstName} {...form.register('firstName')} />}
        </Field>
        <Field label={t('lastName')} error={e.lastName?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.lastName} {...form.register('lastName')} />}
        </Field>
        <Field label={t('phone')} hint={customer ? t('phoneHintCustomer') : t('phoneHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} value={formatPhone(me.user.phone)} disabled dir="ltr" className="text-start" />}
        </Field>
        <Field label={t('email')} error={e.email?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.email} type="email" dir="ltr" className="text-start" {...form.register('email')} />}
        </Field>
        {emailChanging && (
          <Field label={ta('currentPassword')} error={e.currentPassword?.message} hint={t('emailPasswordHint')}>
            {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.currentPassword} autoComplete="current-password" {...form.register('currentPassword')} />}
          </Field>
        )}
        <div className="flex items-end justify-end sm:col-span-2">
          <Button type="submit" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}>
            {t('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

const pwSchema = changePasswordSchema
  .extend({ confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'errors.password_mismatch' });

function PasswordCard() {
  const t = useTranslations('profile');
  const ta = useTranslations('auth');
  const form = useForm<z.input<typeof pwSchema>>({ resolver: zodResolver(pwSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const submit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await post('/me/password', { currentPassword, newPassword });
      form.reset();
      toast.success(t('passwordChanged'));
    } catch (err) {
      apply(err);
    }
  });
  return (
    <Card>
      <CardHeader icon={<KeyRound />} title={t('passwordTitle')} description={t('passwordText')} />
      <form onSubmit={submit} noValidate className="grid gap-4 p-5 sm:grid-cols-3">
        <Field label={ta('currentPassword')} error={e.currentPassword?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.currentPassword} autoComplete="current-password" {...form.register('currentPassword')} />}
        </Field>
        <Field label={ta('newPassword')} error={e.newPassword?.message} hint={ta('passwordRules')}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.newPassword} autoComplete="new-password" {...form.register('newPassword')} />}
        </Field>
        <Field label={ta('confirmPassword')} error={e.confirm?.message}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} aria-invalid={!!e.confirm} autoComplete="new-password" {...form.register('confirm')} />}
        </Field>
        <div className="flex justify-end sm:col-span-3">
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t('changePassword')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function TwoFactorCard() {
  const t = useTranslations('profile.twoFactor');
  const tAll = useTranslations();
  const me = useMe();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [disabling, setDisabling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Kapatma penceresi: şifre ve kod hatası kendi alanının altında gösterilir.
  const [fieldErr, setFieldErr] = useState<{ password?: string; code?: string }>({});
  // Denetim guvenlik-18: telefon kaybolursa girişte kullanılacak tek kullanımlık yedek kodlar (yalnız bir kez gösterilir).
  const [recovery, setRecovery] = useState<{ open: boolean; codes: string[] | null }>({ open: false, codes: null });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    setFieldErr({});
    try {
      await fn();
    } catch (e) {
      const fields = e instanceof ApiError ? e.body.fields : undefined;
      if (fields && Object.keys(fields).length) setFieldErr(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, tAll.has(v) ? tAll(v) : v])));
      else setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {t('title')}
            {me.user.totpEnabled ? <Badge tone="success">{t('on')}</Badge> : <Badge>{t('off')}</Badge>}
          </span>
        }
        description={t('text')}
        actions={
          me.user.totpEnabled ? (
            <Button variant="secondary" onClick={() => setDisabling(true)}>
              {t('disable')}
            </Button>
          ) : (
            <Button variant="secondary" loading={busy && !setup} onClick={() => run(async () => setSetup(await post<{ secret: string; uri: string }>('/me/2fa/setup')))}>
              <ShieldCheck className="size-4" aria-hidden />
              {t('enable')}
            </Button>
          )
        }
      />

      {me.user.totpEnabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('recovery.title')}</p>
            <p className="text-sm text-muted" data-testid="recovery-left">
              {(me.twoFactorRecoveryCodesLeft ?? 0) > 0 ? t('recovery.left', { count: me.twoFactorRecoveryCodesLeft ?? 0 }) : t('recovery.none')}
            </p>
          </div>
          <Button variant="secondary" data-testid="recovery-open" onClick={() => setRecovery({ open: true, codes: null })}>
            <KeyRound className="size-4" aria-hidden />
            {(me.twoFactorRecoveryCodesLeft ?? 0) > 0 ? t('recovery.regenerate') : t('recovery.generate')}
          </Button>
        </div>
      )}

      <Dialog
        open={recovery.open}
        onOpenChange={(o) => !o && (setRecovery({ open: false, codes: null }), setPassword(''), setErr(null), setFieldErr({}))}
        title={t('recovery.title')}
        description={recovery.codes ? t('recovery.shownText') : t('recovery.askText')}
        footer={
          recovery.codes ? (
            <Button onClick={() => (setRecovery({ open: false, codes: null }), setPassword(''))}>{t('recovery.done')}</Button>
          ) : (
            <Button
              loading={busy}
              disabled={!password}
              data-testid="recovery-submit"
              onClick={() =>
                run(async () => {
                  const r = await post<{ codes: string[] }>('/me/2fa/recovery-codes', { password });
                  setRecovery({ open: true, codes: r.codes });
                  setPassword('');
                  await qc.invalidateQueries({ queryKey: meQueryKey });
                })
              }
            >
              {t('recovery.generate')}
            </Button>
          )
        }
      >
        {recovery.codes ? (
          <div className="flex flex-col gap-3">
            <ul dir="ltr" data-testid="recovery-codes" className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-canvas p-3 font-code text-sm text-ink select-all">
              {recovery.codes.map((c) => (
                <li key={c} className="text-center tracking-wider">
                  {c.slice(0, 5)}-{c.slice(5)}
                </li>
              ))}
            </ul>
            <Button
              variant="secondary"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText((recovery.codes ?? []).map((c) => `${c.slice(0, 5)}-${c.slice(5)}`).join('\n'))
                  .then(() => toast.success(t('recovery.copied')))
              }
            >
              {t('recovery.copy')}
            </Button>
          </div>
        ) : (
          <Field label={t('password')} error={fieldErr.password ?? err ?? undefined}>
            {(id) => <PasswordInput id={id} data-testid="recovery-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
          </Field>
        )}
      </Dialog>

      <Dialog
        open={!!setup}
        onOpenChange={(o) => !o && (setSetup(null), setCode(''), setErr(null))}
        title={t('setupTitle')}
        description={t('setupText')}
        footer={
          <Button
            loading={busy}
            disabled={code.length !== 6}
            onClick={() =>
              run(async () => {
                await post('/me/2fa/enable', { code });
                await qc.invalidateQueries({ queryKey: meQueryKey });
                setSetup(null);
                setCode('');
                toast.success(t('enabled'));
              })
            }
          >
            {t('confirm')}
          </Button>
        }
      >
        {setup && (
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-xl border border-line bg-white p-3">
              <QRCodeSVG value={setup.uri} size={176} />
            </div>
            <p className="text-center text-xs text-muted">
              {t('manual')}{' '}
              <code dir="ltr" className="font-mono break-all text-ink select-all">
                {setup.secret}
              </code>
            </p>
            <Field label={t('code')} error={err ?? undefined} className="w-full">
              {(id) => (
                <Input id={id} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.4em]" />
              )}
            </Field>
          </div>
        )}
      </Dialog>

      <Dialog
        open={disabling}
        onOpenChange={(o) => !o && (setDisabling(false), setPassword(''), setCode(''), setErr(null), setFieldErr({}))}
        title={t('disableTitle')}
        description={t('disableText')}
        footer={
          <Button
            variant="danger"
            loading={busy}
            disabled={!password || code.length !== 6}
            onClick={() =>
              run(async () => {
                await post('/me/2fa/disable', { password, code });
                await qc.invalidateQueries({ queryKey: meQueryKey });
                setDisabling(false);
                setPassword('');
                setCode('');
                toast.success(t('disabled'));
              })
            }
          >
            {t('disable')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t('password')} error={fieldErr.password ?? err ?? undefined}>
            {(id) => <PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
          </Field>
          <Field label={t('code')} error={fieldErr.code}>
            {(id) => (
              <Input id={id} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.4em]" />
            )}
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

function SessionsCard({ hideIp = false }: { hideIp?: boolean }) {
  const t = useTranslations('profile');
  const errorText = useErrorText();
  const sessions = useQuery({ queryKey: ['my-sessions'], queryFn: () => api<SessionRow[]>('/me/sessions') });
  return (
    <Card>
      <CardHeader icon={<MonitorSmartphone />} title={t('sessionsTitle')} description={t('sessionsText')} />
      <div className="p-5">
        {sessions.data ? (
          <SessionList
            sessions={sessions.data}
            hideIp={hideIp}
            action={(s) =>
              !s.current && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await del(`/me/sessions/${s.id}`);
                      void sessions.refetch();
                    } catch (e) {
                      toast.error(errorText(e));
                    }
                  }}
                >
                  {t('endSession')}
                </Button>
              )
            }
          />
        ) : (
          <Skeleton className="h-12" />
        )}
      </div>
    </Card>
  );
}

/** Sayfanın başında kim olduğunuzu gösteren kart: fotoğraf (yoksa baş harfler; dokununca yüklenir), ad, rol, telefon, güvenlik durumu. */
function IdentityCard() {
  const t = useTranslations('profile');
  const me = useMe();
  const customer = useIsCustomer();
  const u = me.user;
  const roles = me.roles.map((r) => r.name);
  return (
    <Card className="flex flex-wrap items-center gap-x-5 gap-y-4 p-5">
      <ProfilePhoto />
      <div className="min-w-0 flex-1 basis-52">
        <p className="truncate text-lg font-semibold">
          {u.firstName} {u.lastName}
        </p>
        <p className="mt-0.5 text-sm text-muted">
          {roles.length ? roles.join(', ') : me.tenant.name}
          <span aria-hidden> · </span>
          <span className="ltr-nums" dir="ltr">
            {formatPhone(u.phone)}
          </span>
        </p>
        {/* ekran-portal-15: müşteride iki adımlı doğrulama rozeti yalnız açıksa görünür ("kapalı" uyarısı kafa karıştırır). */}
        <p className={customer && !u.totpEnabled ? 'hidden' : 'mt-2 flex flex-wrap gap-2'}>
          {u.totpEnabled ? (
            <Badge tone="success">
              <ShieldCheck className="size-3.5" aria-hidden />
              {t('identity.twoFactorOn')}
            </Badge>
          ) : (
            <Badge tone="neutral">
              <Shield className="size-3.5" aria-hidden />
              {t('identity.twoFactorOff')}
            </Badge>
          )}
        </p>
      </div>
      <Link
        href="/profile/notifications"
        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 sm:w-auto text-sm font-medium transition-colors hover:border-brand/40 hover:text-brand"
      >
        <Bell className="size-4" aria-hidden />
        {t('notificationsTitle')}
        <ChevronRight className="size-4 text-muted" aria-hidden />
      </Link>
    </Card>
  );
}

export default function ProfilePage() {
  const t = useTranslations('profile');
  const tn = useTranslations('nav');
  const quick = useQuickCreate();
  const me = useMe();
  const customer = useIsCustomer();
  return (
    <div className="flex flex-col gap-6">
      {/* Cenk 22.12.2026: avatardan açılınca geri dönüş yolu; geri gelinen sayfaya (lib/nav-stack), doğrudan açılınca Ana sayfa. */}
      <div className="-mb-6">
        <BackLink href="/">{tn('dashboard')}</BackLink>
      </div>
      <PageHeader icon={<UserRound />} title={t('title')} description={t('description')} />
      <IdentityCard />
      <ProfileCard />
      <Card>
        <ThemeRow />
      </Card>
      <LanguageCard />
      {quick && <LinkTile href="/settings/quick-menu" icon={<Zap />} title={tn('quickMenu')} text={t('quickMenuText')} />}
      <PasswordCard />
      {customer ? (
        // ekran-portal-15 (24.12.2026 denetim): müşteri profilinde teknik bölümler kapalı gelir; IP adresi gösterilmez.
        <details data-testid="profile-advanced" className="group rounded-2xl border border-line bg-surface">
          <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-2xl px-5 text-base font-semibold text-ink focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            <Shield className="size-5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              {t('advancedTitle')}
              <span className="block text-sm font-normal text-muted">{t('advancedText')}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <div className="flex flex-col gap-6 border-t border-line p-4">
            <TwoFactorCard />
            <SessionsCard hideIp />
          </div>
        </details>
      ) : (
        <>
          <TwoFactorCard />
          <SessionsCard />
        </>
      )}
      {/* Aşama 14: Apple/Google şartı — hesabımı sil (müşteri: anonimleştirme, personel: talep) */}
      <DeleteAccountCard totpEnabled={me.user.totpEnabled} />
    </div>
  );
}
