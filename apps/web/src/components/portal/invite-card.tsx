'use client';
import { CUSTOMER_ROLE_KEYS, type CustomerRoleKey } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, Trash2, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Badge, Card, CardHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

type Invite = { id: string; code: string; roleKey: CustomerRoleKey | null; validUntil: string | null; maxUses: number | null; usedCount: number; expired: boolean };

/** Cari/bina kartında portal davet kodları. Cari düzeyinde yalnızca yönetici daveti verilir. */
export function InviteCard({ scopeType, scopeId }: { scopeType: 'BUILDING' | 'CUSTOMER'; scopeId: string }) {
  const t = useTranslations('invites');
  const can = useCan();
  const d = useDate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const key = ['invites', scopeType, scopeId];
  const q = useQuery({ queryKey: key, queryFn: () => api<Invite[]>(`/invite-codes?scopeType=${scopeType}&scopeId=${scopeId}`), enabled: can('portal.manage') });
  const roles = scopeType === 'CUSTOMER' ? (['building_manager'] as const) : CUSTOMER_ROLE_KEYS;
  const [roleKey, setRoleKey] = useState<CustomerRoleKey>(roles[0]);
  const [maxUses, setMaxUses] = useState('');
  const [busy, setBusy] = useState(false);
  if (!can('portal.manage')) return null;
  const link = (code: string) => `${window.location.origin}/register?code=${code}`;

  const create = async () => {
    setBusy(true);
    try {
      await post('/invite-codes', { scopeType, scopeId, roleKey, validDays: 30, maxUses: maxUses ? Number(maxUses) : null });
      void qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader icon={<UserPlus />} title={t('title')} description={scopeType === 'CUSTOMER' ? t('descriptionCustomer') : t('descriptionBuilding')} />
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('role')} className="min-w-44">
            {(id) => (
              <Select id={id} value={roleKey} onChange={(e) => setRoleKey(e.target.value as CustomerRoleKey)}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('maxUses')}>
            {(id) => <Input id={id} type="number" min={1} placeholder={t('maxUsesHint')} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} className="w-36!" />}
          </Field>
          <Button loading={busy} onClick={create}>
            <Plus className="size-4" aria-hidden />
            {t('create')}
          </Button>
        </div>
        {q.data && q.data.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {q.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="font-code text-base font-semibold tracking-wider">{i.code}</span>
                <span>{i.roleKey ? t(`roles.${i.roleKey}`) : ''}</span>
                <span className="text-muted">
                  {t('usage', { used: i.usedCount, max: i.maxUses ?? '∞' })} · {t('until', { date: d.date(i.validUntil) })}
                </span>
                {i.expired && <Badge>{t('expired')}</Badge>}
                <span className="ms-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('copy', { code: i.code })}
                    onClick={() => void navigator.clipboard?.writeText(link(i.code)).then(() => toast.success(t('copied')))}
                  >
                    <Copy className="size-4" aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('remove', { code: i.code })}
                    onClick={() => void post(`/invite-codes/${i.id}/archive`).then(() => qc.invalidateQueries({ queryKey: key }))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
