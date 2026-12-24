'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MessagesSquare, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ReplyBox, Thread } from '@/components/conversations/thread';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { Badge, Card, FactStrip, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import type { StaffConversationDetail } from '@/lib/conversations';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Müşteri mesajı ayrıntısı (22.12.2026): yazışma, yanıt / iç not, "Çözüldü" / "Yeniden aç", personele atama.
 * İç not müşteriye hiç görünmez. Açınca okundu sayılır (menü rozeti azalır).
 */
export default function CustomerMessagePage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('conversations');
  const tr = useTranslations('announcements.roles');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const d = useDate();
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['conversations', id], queryFn: () => api<StaffConversationDetail>(`/conversations/${id}`) });
  const manage = can('conversation.manage');
  const assignees = useQuery({ queryKey: ['conversations', 'assignees'], queryFn: () => api<{ id: string; name: string }[]>('/conversations/assignees'), enabled: manage });
  const c = q.data;
  useEffect(() => {
    if (c) void qc.invalidateQueries({ queryKey: ['conversations', 'summary'] });
  }, [c?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['conversations'] });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const send = async (body: string, internal: boolean) => {
    try {
      await post(`/conversations/${id}/messages`, { body, internal });
      toast.success(internal ? t('noteSaved') : t('sent'));
      refresh();
    } catch (e) {
      toast.error(errorText(e));
      throw e;
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/customer-messages">{t('title')}</BackLink>
      <PageHeader
        icon={<MessagesSquare />}
        title={c?.subject ?? t('title')}
        description={c ? [c.number, c.customer.name, c.building && c.building.name !== c.customer.name ? c.building.name : null].filter(Boolean).join(' · ') : undefined}
        actions={
          c &&
          (c.status === 'OPEN' ? (
            <Button variant="secondary" loading={busy} onClick={() => void act(() => post(`/conversations/${id}/resolve`), t('resolvedToast'))} data-testid="conversation-resolve">
              <CheckCircle2 className="size-4" aria-hidden />
              {t('resolve')}
            </Button>
          ) : (
            <Button variant="secondary" loading={busy} onClick={() => void act(() => post(`/conversations/${id}/reopen`), t('reopenedToast'))}>
              <RotateCcw className="size-4" aria-hidden />
              {t('reopen')}
            </Button>
          ))
        }
      />
      {q.isLoading ? (
        <Skeleton className="h-60" />
      ) : q.isError || !c ? (
        <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
      ) : (
        <>
          <Card className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={c.status === 'OPEN' ? 'warning' : 'success'}>{t(`status.${c.status}`)}</Badge>
              <Badge tone="brand">{t(`recipient.${c.recipient}`) + (c.technician ? ` (${c.technician.name})` : '')}</Badge>
            </div>
            <FactStrip
              items={[
                { label: t('writer'), value: [c.createdBy.name, c.createdByRole?.key ? tr(c.createdByRole.key as 'resident') : c.createdByRole?.name, c.createdBy.phone].filter(Boolean).join(' · ') },
                { label: t('customer'), value: can('customer.read') ? <Link className="text-brand hover:underline" href={`/customers/${c.customer.id}`}>{c.customer.name}</Link> : c.customer.name },
                ...(c.building ? [{ label: t('building'), value: c.building.name }] : []),
              ]}
            />
            {manage ? (
              <Field label={t('assignee')} className="max-w-sm">
                {(fid) => (
                  <Select
                    id={fid}
                    value={c.assignee?.id ?? ''}
                    disabled={busy}
                    data-testid="conversation-assignee"
                    onChange={(e) => {
                      const v = e.target.value || null;
                      void act(() => post(`/conversations/${id}/assign`, { assigneeId: v }), t('assignedToast'));
                    }}
                  >
                    <option value="">{t('unassigned')}</option>
                    {(assignees.data ?? []).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : (
              <p className="text-[0.8125rem] text-muted">{c.assignee ? t('assignedTo', { name: c.assignee.name }) : t('unassigned')}</p>
            )}
          </Card>
          <Card>
            <Thread messages={c.messages} ownSide="STAFF" />
            {/* backend-saha-17: müşterinin son mesajını hangi personel açtı. */}
            {!!c.readers?.length && (
              <p className="px-4 pb-3 text-[13px] text-muted" data-testid="conversation-readers">
                {t('readBy', { names: c.readers.map((r) => `${r.name} (${d.dateTime(r.readAt)})`).join(', ') })}
              </p>
            )}
            <ReplyBox allowInternal onSend={send} disabledText={c.status === 'RESOLVED' ? t('resolvedHint') : undefined} />
          </Card>
          <p className="text-[0.8125rem] text-muted">{t('noAttachments')}</p>
        </>
      )}
    </div>
  );
}
