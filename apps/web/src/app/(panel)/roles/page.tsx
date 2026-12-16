'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { roleSchema, type RoleInput } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Lock, Plus, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useApplyServerError } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Role } from '@/lib/types';

function NewRoleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations('roles');
  const router = useRouter();
  const qc = useQueryClient();
  const form = useForm<RoleInput>({ resolver: zodResolver(roleSchema), defaultValues: { name: '', description: '', side: 'COMPANY', permissions: [] } });
  const apply = useApplyServerError(form.setError);
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    try {
      const r = await post<Role>('/roles', v);
      await qc.invalidateQueries({ queryKey: ['roles'] });
      router.push(`/roles/${r.id}`);
    } catch (err) {
      apply(err);
    }
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<ShieldCheck />}
      title={t('new')}
      description={t('newText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button loading={form.formState.isSubmitting} onClick={submit}>
            {t('create')}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field label={t('form.name')} error={e.name?.message}>
          {(id, d) => <Input id={id} aria-describedby={d} aria-invalid={!!e.name} autoFocus {...form.register('name')} />}
        </Field>
        <Field label={t('form.side')} hint={t('form.sideHint')}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} {...form.register('side')}>
              <option value="COMPANY">{t('side.COMPANY')}</option>
              <option value="CUSTOMER">{t('side.CUSTOMER')}</option>
            </Select>
          )}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export default function RolesPage() {
  const t = useTranslations('roles');
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });

  const groups = (['COMPANY', 'CUSTOMER'] as const).map((side) => ({ side, items: (roles.data ?? []).filter((r) => r.side === side) }));

  return (
    <div>
      <PageHeader
        icon={<ShieldCheck />}
        title={t('title')}
        description={t('description')}
        actions={
          can('role.manage') && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          )
        }
      />
      {roles.isLoading ? (
        <Skeleton className="h-64" />
      ) : !roles.data?.length ? (
        <EmptyState icon={<ShieldCheck className="size-8" />} title={t('empty')} />
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map(
            (g) =>
              g.items.length > 0 && (
                <section key={g.side}>
                  <h2 className="mb-2 text-sm font-semibold text-muted">{t(`sideTitle.${g.side}`)}</h2>
                  <Card>
                    <ul className="divide-y divide-line">
                      {g.items.map((r) => (
                        <li key={r.id}>
                          <Link href={`/roles/${r.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-canvas/60">
                            <div className="min-w-0 flex-1">
                              <p className="flex flex-wrap items-center gap-2 font-medium">
                                {r.name}
                                {r.locked && <Lock className="size-3.5 text-muted" aria-label={t('locked')} />}
                                {r.systemKey && <Badge>{t('template')}</Badge>}
                              </p>
                              {r.description && <p className="mt-0.5 truncate text-sm text-muted">{r.description}</p>}
                            </div>
                            <div className="hidden shrink-0 text-end text-sm text-muted sm:block">
                              <p>{t('userCount', { count: r.userCount })}</p>
                              <p>{r.locked ? t('allPermissions') : t('permissionCount', { count: r.permissions.length })}</p>
                            </div>
                            <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </section>
              ),
          )}
        </div>
      )}
      <NewRoleDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
