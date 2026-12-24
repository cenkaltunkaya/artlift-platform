'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Phone, UserX, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Badge, EmptyState } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone, useDate } from '@/lib/format';
import type { CustomerUser } from '@/lib/portal';

/** Müşteri tarafı kişi listesi: onay bekleyene onay/ret, aktif olana (ofiste) pasife alma. */
export function CustomerUserList({ users, canDeactivate, queryKey, empty }: { users: CustomerUser[]; canDeactivate?: boolean; queryKey: unknown[]; /** Liste boşken gösterilecek kutu (verilmezse kısa "Kayıt yok"). */ empty?: ReactNode }) {
  const t = useTranslations('portalUsers');
  const d = useDate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<CustomerUser | null>(null);
  const [reason, setReason] = useState('');

  const act = async (u: CustomerUser, path: string, body?: object, ok?: string) => {
    setBusy(u.id);
    try {
      await post(path, body);
      if (ok) toast.success(ok);
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ['portal'] });
      // Menüdeki "Onaylar" sayısı hemen düşsün (denetim 24.12, web-kod-16).
      void qc.invalidateQueries({ queryKey: ['approval-inbox'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!users.length) return empty ?? <EmptyState title={t('empty')} />;
  return (
    <>
      <ul className="divide-y divide-line">
        {users.map((u) => (
          <li key={u.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {u.firstName} {u.lastName}
                <Badge tone={u.status === 'PENDING' ? 'warning' : u.status === 'ACTIVE' && !u.archivedAt ? 'success' : 'neutral'}>{t(`status.${u.archivedAt ? 'INACTIVE' : u.status}`)}</Badge>
              </p>
              {u.roleAssignments.map((a, i) => (
                <p key={i} className="text-sm text-muted">
                  {a.role.name} · {a.place}
                  {a.scopeType === 'CUSTOMER' ? ` (${t('allBuildings')})` : a.customerName && a.customerName !== a.place ? ` · ${a.customerName}` : ''}
                </p>
              ))}
              <p className="text-[0.8125rem] text-muted">
                <a href={`tel:${u.phone}`} className="inline-flex items-center gap-1 text-brand" dir="ltr">
                  <Phone className="size-3.5" aria-hidden />
                  {formatPhone(u.phone)}
                </a>
                {' · '}
                {t('registered', { date: d.date(u.createdAt) })}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {u.status === 'PENDING' && !u.archivedAt && (
                <>
                  <Button size="sm" loading={busy === u.id} onClick={() => void act(u, `/portal/approvals/${u.id}/approve`, undefined, t('approved'))}>
                    <Check className="size-4" aria-hidden />
                    {t('approve')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setRejecting(u)}>
                    <X className="size-4" aria-hidden />
                    {t('reject')}
                  </Button>
                </>
              )}
              {canDeactivate && u.status === 'ACTIVE' && !u.archivedAt && (
                <Button size="sm" variant="ghost" loading={busy === u.id} onClick={() => void act(u, `/customer-users/${u.id}/deactivate`, undefined, t('deactivated'))}>
                  <UserX className="size-4" aria-hidden />
                  {t('deactivate')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Dialog
        open={!!rejecting}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={t('rejectTitle', { name: rejecting ? `${rejecting.firstName} ${rejecting.lastName}` : '' })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (rejecting) void act(rejecting, `/portal/approvals/${rejecting.id}/reject`, { reason }, t('rejected'));
                setRejecting(null);
                setReason('');
              }}
            >
              {t('reject')}
            </Button>
          </>
        }
      >
        <Field label={t('reason')}>{(id) => <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Dialog>
    </>
  );
}
