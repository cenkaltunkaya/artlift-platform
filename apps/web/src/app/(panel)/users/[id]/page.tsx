'use client';
import { BackLink } from '@/components/registry/back-link';
import { toLocale, type Permission } from '@artlift/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, IdCard, ImageOff, KeyRound, LogOut, MonitorSmartphone, MoreHorizontal, RotateCcw, ShieldOff, SlidersHorizontal, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { CopySecret } from '@/components/copy-secret';
import { SessionList } from '@/components/session-list';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { PasswordInput } from '@/components/password-input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { PermissionOverrides } from '@/components/users/permission-overrides';
import { UserStatusBadge } from '@/components/users/status-badge';
import { UserForm } from '@/components/users/user-form';
import { api, ApiError, del, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { Avatar } from '@/components/ui/avatar';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import type { Role, SessionRow, User } from '@/lib/types';

export default function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('users');
  const me = useMe();
  const can = useCan();
  const d = useDate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  // Denetim guvenlik-18: telefonunu kaybeden kişinin iki adımlı doğrulamasını firma sahibi kendi şifresiyle sıfırlar.
  const [reset2fa, setReset2fa] = useState<{ password: string; totp: string; busy: boolean; error: string | null } | null>(null);

  const key = ['user', id];
  const user = useQuery({ queryKey: key, queryFn: () => api<User>(`/users/${id}`) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const sessions = useQuery({
    queryKey: ['user-sessions', id],
    queryFn: () => api<SessionRow[]>(`/users/${id}/sessions`),
    enabled: can('user.manage_sessions'),
  });

  const updated = (u: User) => {
    qc.setQueryData(key, u);
    void qc.invalidateQueries({ queryKey: ['users'] });
  };
  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') void user.refetch();
    toast.error(errorText(e));
    // Aşama 12: açık maddeler (zimmet, borç, kasa...) varsa gerekçe personel kartındaki ayrılış listesinde yazılır.
    if (e instanceof ApiError && e.code === 'OFFBOARDING_REASON_REQUIRED' && can('staff.read'))
      window.location.assign(`/staff/${id}?tab=offboarding`);
  };

  const revokeSessions = useMutation({
    mutationFn: () => post(`/users/${id}/sessions/revoke`),
    onSuccess: () => {
      toast.success(t('sessionsRevoked'));
      void sessions.refetch();
    },
    onError: fail,
  });

  if (user.isLoading) return <Skeleton className="h-64" />;
  if (user.error || !user.data) {
    return <EmptyState title={t('notFound')} action={<Link href="/users" className="text-brand hover:underline">{t('title')}</Link>} />;
  }

  const u = user.data;
  const isSelf = u.id === me.user.id;
  const archived = u.status === 'INACTIVE';
  const isOwner = u.roleAssignments.some((r) => r.role.systemKey === 'owner');
  const fromRoles = new Set<Permission>(
    (roles.data ?? []).filter((r) => u.roleAssignments.some((a) => a.role.id === r.id)).flatMap((r) => r.permissions),
  );
  const canEdit = can('user.update') && !archived;

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <div>
        <BackLink href="/users">{t('title')}</BackLink>
        <div className="flex flex-wrap items-center gap-4">
          <Avatar user={u} size="xl" tone="brand" />
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              {fullName(u)}
              <UserStatusBadge status={u.status} />
              {u.mustChangePassword && <Badge tone="warning">{t('mustChange')}</Badge>}
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              <span className="ltr-nums">{formatPhone(u.phone)}</span>
              {' · '}
              {u.lastLoginAt ? t('lastLogin', { date: d.dateTime(u.lastLoginAt) }) : t('neverLoggedIn')}
            </p>
          </div>
          {/* Denetim 24.12.2026 (urun-30): aynı kişinin personel kartına tek dokunuş (işe giriş, izin, belgeler). */}
          {can('staff.read') && u.roleAssignments.some((a) => a.role.side === 'COMPANY') && (
            <LinkButton href={`/staff/${id}`} variant="secondary" data-testid="user-staff-card">
              <IdCard className="size-4" aria-hidden />
              {t('staffCard')}
            </LinkButton>
          )}
          <Menu>
            <MenuTrigger asChild>
              <Button variant="secondary" aria-label={t('actions')}>
                <MoreHorizontal className="size-4" />
                <span className="hidden sm:inline">{t('actions')}</span>
              </Button>
            </MenuTrigger>
            <MenuContent>
              {can('user.reset_password') && !archived && (
                <MenuItem
                  icon={<KeyRound />}
                  onSelect={() =>
                    confirm({
                      title: t('resetTitle'),
                      description: t('resetText'),
                      confirmLabel: t('resetConfirm'),
                      run: async () => {
                        try {
                          const r = await post<{ tempPassword: string }>(`/users/${id}/reset-password`);
                          setTempPassword(r.tempPassword);
                          void user.refetch();
                        } catch (e) {
                          fail(e);
                        }
                      },
                    })
                  }
                >
                  {t('resetPassword')}
                </MenuItem>
              )}
              {me.isOwner && !isSelf && u.totpEnabled && (
                <MenuItem icon={<ShieldOff />} onSelect={() => setReset2fa({ password: '', totp: '', busy: false, error: null })}>
                  {t('reset2fa.action')}
                </MenuItem>
              )}
              {can('user.manage_sessions') && (
                <MenuItem icon={<LogOut />} onSelect={() => revokeSessions.mutate()}>
                  {t('revokeSessions')}
                </MenuItem>
              )}
              {/* 22.12.2026: uygunsuz fotoğrafı personel yöneticisi kaldırabilir (yükleyemez; yalnız kişi kendisi yükler). */}
              {(can('user.update') || can('staff.manage')) && !isSelf && u.photoFileId && (
                <MenuItem
                  icon={<ImageOff />}
                  onSelect={() =>
                    confirm({
                      title: t('removePhotoTitle', { name: fullName(u) }),
                      description: t('removePhotoText'),
                      confirmLabel: t('removePhoto'),
                      danger: true,
                      run: async () => {
                        try {
                          await del(`/users/${id}/photo`);
                          updated({ ...u, photoFileId: null });
                          toast.success(t('photoRemoved'));
                        } catch (e) {
                          fail(e);
                        }
                      },
                    })
                  }
                >
                  {t('removePhoto')}
                </MenuItem>
              )}
              {can('user.archive') && !isSelf && !archived && (
                <MenuItem
                  icon={<Archive />}
                  danger
                  onSelect={() =>
                    confirm({
                      title: t('archiveTitle', { name: fullName(u) }),
                      description: t('archiveText'),
                      confirmLabel: t('archive'),
                      danger: true,
                      run: async () => {
                        try {
                          updated(await post<User>(`/users/${id}/archive`));
                          toast.success(t('archived'));
                        } catch (e) {
                          fail(e);
                        }
                      },
                    })
                  }
                >
                  {t('archive')}
                </MenuItem>
              )}
              {can('user.archive') && archived && (
                <MenuItem
                  icon={<RotateCcw />}
                  onSelect={async () => {
                    try {
                      updated(await post<User>(`/users/${id}/restore`));
                      toast.success(t('restored'));
                    } catch (e) {
                      fail(e);
                    }
                  }}
                >
                  {t('restore')}
                </MenuItem>
              )}
            </MenuContent>
          </Menu>
        </div>
      </div>

      {archived && <Alert tone="warning">{t('archivedInfo', { date: d.dateTime(u.archivedAt) })}</Alert>}

      <Card>
        <CardHeader icon={<UserRound />} title={t('infoTitle')} />
        <div>
          <UserForm
            key={u.version}
            disabled={!canEdit}
            lockOwnerRole={isSelf}
            submitLabel={t('save')}
            defaultValues={{
              firstName: u.firstName,
              lastName: u.lastName,
              phone: formatPhone(u.phone),
              email: u.email ?? '',
              locale: toLocale(u.locale),
              roleAssignments: u.roleAssignments.map((r) => ({ roleId: r.role.id, scopeType: r.scopeType, scopeId: r.scopeId })),
            }}
            onSubmit={async (v) => {
              try {
                updated(await patch<User>(`/users/${id}`, { ...v, version: u.version }));
                toast.success(t('saved'));
              } catch (e) {
                if (e instanceof ApiError && !e.body.fields) {
                  fail(e);
                  return;
                }
                throw e;
              }
            }}
          />
        </div>
      </Card>

      <Card>
        <CardHeader icon={<SlidersHorizontal />} title={t('overrides.title')} description={t('overrides.description')} />
        <div className="p-5">
          <PermissionOverrides
            key={`${u.version}-${roles.dataUpdatedAt}`}
            isOwner={isOwner}
            fromRoles={fromRoles}
            value={u.permissionOverrides}
            disabled={!canEdit}
            onSave={async (overrides) => {
              try {
                updated(await patch<User>(`/users/${id}`, { version: u.version, permissionOverrides: overrides }));
                toast.success(t('saved'));
              } catch (e) {
                fail(e);
              }
            }}
          />
        </div>
      </Card>

      {can('user.manage_sessions') && (
        <Card>
          <CardHeader icon={<MonitorSmartphone />} title={t('sessionsTitle')} description={t('sessionsDescription')} />
          <div className="p-5">{sessions.data ? <SessionList sessions={sessions.data} /> : <Skeleton className="h-12" />}</div>
        </Card>
      )}

      <Dialog
        open={!!reset2fa}
        onOpenChange={(o) => !o && setReset2fa(null)}
        title={t('reset2fa.title', { name: fullName(u) })}
        description={t('reset2fa.text')}
        footer={
          <Button
            variant="danger"
            data-testid="reset2fa-submit"
            loading={reset2fa?.busy}
            disabled={!reset2fa?.password || (me.user.totpEnabled && reset2fa.totp.length !== 6)}
            onClick={async () => {
              if (!reset2fa) return;
              setReset2fa({ ...reset2fa, busy: true, error: null });
              try {
                await post(`/users/${id}/2fa/reset`, { password: reset2fa.password, ...(me.user.totpEnabled ? { totp: reset2fa.totp } : {}) });
                setReset2fa(null);
                toast.success(t('reset2fa.done'));
                void user.refetch();
              } catch (e) {
                setReset2fa({ ...reset2fa, busy: false, error: errorText(e) });
              }
            }}
          >
            {t('reset2fa.confirm')}
          </Button>
        }
      >
        {reset2fa && (
          <div className="flex flex-col gap-4">
            <Field label={t('reset2fa.password')} error={reset2fa.error ?? undefined}>
              {(fid) => (
                <PasswordInput id={fid} data-testid="reset2fa-password" value={reset2fa.password} onChange={(e) => setReset2fa({ ...reset2fa, password: e.target.value })} autoComplete="current-password" />
              )}
            </Field>
            {me.user.totpEnabled && (
              <Field label={t('reset2fa.totp')}>
                {(fid) => (
                  <Input id={fid} value={reset2fa.totp} onChange={(e) => setReset2fa({ ...reset2fa, totp: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.4em]" />
                )}
              </Field>
            )}
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!tempPassword}
        onOpenChange={(o) => !o && setTempPassword(null)}
        title={t('createdTitle')}
        description={t('resetDoneText')}
        footer={<Button onClick={() => setTempPassword(null)}>{t('done')}</Button>}
      >
        {tempPassword && <CopySecret value={tempPassword} />}
      </Dialog>
    </div>
  );
}
