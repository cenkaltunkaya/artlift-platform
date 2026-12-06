'use client';
import type { Permission } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, Copy, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { MODULES, permissionsOf, usePermissionLabel } from '@/components/permissions/catalog';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Role } from '@/lib/types';

export default function RoleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('roles');
  const label = usePermissionLabel();
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const role = useQuery({ queryKey: ['role', id], queryFn: () => api<Role>(`/roles/${id}`) });

  const [draft, setDraft] = useState<Role | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [copyName, setCopyName] = useState<string | null>(null);
  useEffect(() => {
    if (role.data) setDraft(role.data);
  }, [role.data]);

  if (role.isLoading || (!draft && !role.error)) return <Skeleton className="h-96" />;
  if (role.error || !role.data || !draft) return <EmptyState title={t('notFound')} />;

  const r = role.data;
  const editable = can('role.manage') && !r.archivedAt;
  const permsEditable = editable && !r.locked;
  const has = new Set(draft.permissions);
  const dirty =
    draft.name !== r.name ||
    draft.description !== r.description ||
    draft.webAccess !== r.webAccess ||
    draft.mobileAccess !== r.mobileAccess ||
    draft.permissions.length !== r.permissions.length ||
    draft.permissions.some((p) => !r.permissions.includes(p));

  const toggle = (ps: Permission[], on: boolean) => {
    const next = new Set(has);
    ps.forEach((p) => (on ? next.add(p) : next.delete(p)));
    setDraft({ ...draft, permissions: [...next] });
  };

  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.body.fields) setFieldErr(e.body.fields);
    else toast.error(errorText(e));
    if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') void role.refetch();
  };

  const save = async () => {
    setSaving(true);
    setFieldErr({});
    try {
      const next = await patch<Role>(`/roles/${id}`, {
        name: draft.name,
        description: draft.description,
        side: draft.side,
        webAccess: draft.webAccess,
        mobileAccess: draft.mobileAccess,
        permissions: draft.permissions,
        version: r.version,
      });
      qc.setQueryData(['role', id], next);
      void qc.invalidateQueries({ queryKey: ['roles'] });
      void qc.invalidateQueries({ queryKey: ['me'] });
      toast.success(t('saved'));
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-20">
      {dialog}
      <div>
        <Link href="/roles" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t('title')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="flex flex-1 flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
            {r.name}
            <Badge tone="brand">{t(`side.${r.side}`)}</Badge>
            {r.archivedAt && <Badge>{t('archived')}</Badge>}
          </h1>
          {can('role.manage') && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setCopyName(t('copyOf', { name: r.name }))}>
                <Copy className="size-4" aria-hidden />
                {t('duplicate')}
              </Button>
              {!r.systemKey && !r.archivedAt && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    confirm({
                      title: t('archiveTitle', { name: r.name }),
                      description: t('archiveText'),
                      confirmLabel: t('archive'),
                      danger: true,
                      run: async () => {
                        try {
                          await post(`/roles/${id}/archive`);
                          await qc.invalidateQueries({ queryKey: ['roles'] });
                          router.replace('/roles');
                        } catch (e) {
                          fail(e);
                        }
                      },
                    })
                  }
                >
                  <Archive className="size-4" aria-hidden />
                  {t('archive')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {r.locked && (
        <Alert tone="brand">
          <span className="flex items-center gap-2">
            <Lock className="size-4 shrink-0" aria-hidden />
            {t('lockedInfo')}
          </span>
        </Alert>
      )}

      <Card>
        <CardHeader title={t('infoTitle')} />
        <fieldset disabled={!editable} className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label={t('form.name')} error={fieldErr.name}>
            {(fid, d) => <Input id={fid} aria-describedby={d} aria-invalid={!!fieldErr.name} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}
          </Field>
          <Field label={t('form.description')} error={fieldErr.description} className="sm:row-span-2">
            {(fid, d) => <Textarea id={fid} aria-describedby={d} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />}
          </Field>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t('form.access')}</span>
            <Checkbox label={t('form.web')} checked={draft.webAccess} disabled={r.locked} onChange={(e) => setDraft({ ...draft, webAccess: e.target.checked })} />
            <Checkbox label={t('form.mobile')} checked={draft.mobileAccess} onChange={(e) => setDraft({ ...draft, mobileAccess: e.target.checked })} />
          </div>
        </fieldset>
      </Card>

      <Card>
        <CardHeader title={t('permissionsTitle')} description={t('permissionsDescription')} />
        <div className="grid gap-4 p-5 md:grid-cols-2">
          {MODULES.map((m) => {
            const ps = permissionsOf(m);
            const count = ps.filter((p) => has.has(p)).length;
            return (
              <div key={m} className="rounded-lg border border-line">
                <div className="flex items-center justify-between gap-2 border-b border-line bg-canvas/60 px-3 py-2">
                  <Checkbox
                    label={<span className="font-medium">{label.module(m)}</span>}
                    checked={count === ps.length}
                    ref={(el) => {
                      if (el) el.indeterminate = count > 0 && count < ps.length;
                    }}
                    disabled={!permsEditable}
                    onChange={(e) => toggle(ps, e.target.checked)}
                  />
                  <span className="text-xs text-muted">
                    {count}/{ps.length}
                  </span>
                </div>
                <ul className="flex flex-col gap-2.5 p-3">
                  {ps.map((p) => (
                    <li key={p}>
                      <Checkbox label={label.permission(p)} checked={has.has(p)} disabled={!permsEditable} onChange={(e) => toggle([p], e.target.checked)} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      {editable && dirty && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:ps-68">
          <div className="mx-auto flex max-w-6xl items-center justify-end gap-2">
            <p className="me-auto hidden text-sm text-muted sm:block">{t('unsaved')}</p>
            <Button variant="ghost" onClick={() => setDraft(r)}>
              {t('discard')}
            </Button>
            <Button loading={saving} onClick={save}>
              {t('save')}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={copyName !== null}
        onOpenChange={(o) => !o && setCopyName(null)}
        title={t('duplicateTitle')}
        description={t('duplicateText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopyName(null)}>
              {t('cancel')}
            </Button>
            <Button
              onClick={async () => {
                try {
                  const c = await post<Role>(`/roles/${id}/duplicate`, { name: copyName });
                  await qc.invalidateQueries({ queryKey: ['roles'] });
                  setCopyName(null);
                  router.push(`/roles/${c.id}`);
                } catch (e) {
                  toast.error(errorText(e));
                }
              }}
            >
              {t('duplicate')}
            </Button>
          </>
        }
      >
        <Field label={t('form.name')}>{(fid) => <Input id={fid} value={copyName ?? ''} onChange={(e) => setCopyName(e.target.value)} autoFocus />}</Field>
      </Dialog>
    </div>
  );
}
