'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ChannelIcon, MessageStatusBadge } from '@/components/messages/badges';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { recipientText, refHref, type MessageDetail } from '@/lib/messages';
import { useCan } from '@/lib/session';

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * "Yeniden gönder": ilk basışta düğme onay ister (ikinci basış gönderir). Sunucu aynı mesajın son 10 dakikada
 * gittiğini söylerse (409 MESSAGE_RECENTLY_SENT) uyarı çıkar; yine de gönderilebilir.
 */
function ResendButton({ m }: { m: MessageDetail }) {
  const t = useTranslations('messages.detail');
  const errorText = useErrorText();
  const router = useRouter();
  const qc = useQueryClient();
  const [armed, setArmed] = useState(false);
  const [recent, setRecent] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (confirm: boolean) => {
    setBusy(true);
    try {
      const r = await post<{ id: string }>(`/messages/${m.id}/resend`, { confirm });
      toast.success(t('resent'));
      void qc.invalidateQueries({ queryKey: ['messages'] });
      router.push(`/messages/${r.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MESSAGE_RECENTLY_SENT') setRecent(true);
      else toast.error(errorText(e));
      setArmed(false);
    } finally {
      setBusy(false);
    }
  };
  if (recent)
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="warning">{t('recentWarning')}</Alert>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" className="h-12 sm:h-10" loading={busy} onClick={() => void run(true)}>
            <RotateCw className="size-4" aria-hidden />
            {t('resendAnyway')}
          </Button>
          <Button variant="ghost" className="h-12 sm:h-10" onClick={() => setRecent(false)}>
            {t('cancel')}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button className="h-12 sm:h-10" variant={armed ? 'danger' : 'primary'} loading={busy} onClick={() => (armed ? void run(false) : setArmed(true))}>
          <RotateCw className="size-4" aria-hidden />
          {armed ? t('resendConfirm') : t('resend')}
        </Button>
        {armed && (
          <Button variant="ghost" className="h-12 sm:h-10" onClick={() => setArmed(false)}>
            {t('cancel')}
          </Button>
        )}
      </div>
      <p className="text-[13px] text-muted" aria-live="polite">
        {armed ? t('resendArmedHint', { to: recipientText(m) }) : t('resendHint')}
      </p>
    </div>
  );
}

export default function MessageDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('messages');
  const can = useCan();
  const d = useDate();
  const q = useQuery({ queryKey: ['messages', 'detail', id], queryFn: () => api<MessageDetail>(`/messages/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('detail.notFound')} action={<Link href="/messages" className="text-brand hover:underline">{t('title')}</Link>} />;
  const m = q.data;
  const ref = refHref(m.ref, can);
  const resendable = can('message.resend') && (m.status === 'FAILED' || m.status === 'UNDELIVERED') && m.channel !== 'PUSH' && !!m.to && m.resendable !== false;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/messages">{t('title')}</BackLink>
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
          <HeaderIcon>
            <ChannelIcon channel={m.channel} />
          </HeaderIcon>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
            {t(`kind.${m.kind}`)}
            <MessageStatusBadge m={m} />
            {m.urgent && <Badge tone="danger">{t('urgent')}</Badge>}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {t(`channel.${m.channel}`)} · {d.dateTime(m.createdAt)}
          </p>
        </div>
      </div>

      {m.status === 'QUEUED' && m.holdReason && <Alert tone="warning">{t('detail.held', { reason: t(`hold.${m.holdReason as 'QUIET_HOURS'}`), at: d.dateTime(m.notBefore) })}</Alert>}
      {m.status === 'SKIPPED' && m.skipReason && <Alert tone="warning">{t('detail.skipped', { reason: t.has(`skip.${m.skipReason}`) ? t(`skip.${m.skipReason}`) : m.skipReason })}</Alert>}
      {(m.status === 'FAILED' || m.status === 'UNDELIVERED') && <Alert tone="danger">{t('detail.failed', { error: m.error ?? '—' })}</Alert>}
      {m.status === 'QUEUED' && m.nextAttemptAt && m.attempts > 0 && <Alert tone="brand">{t('detail.retrying', { attempts: m.attempts, at: d.dateTime(m.nextAttemptAt) })}</Alert>}

      <Card>
        <CardHeader title={t('detail.info')} />
        <dl className="flex flex-col gap-3 p-5">
          <Row label={t('col.recipient')}>
            <span dir="ltr">{recipientText(m)}</span>
          </Row>
          {m.customer && (
            <Row label={t('col.customer')}>
              {can('customer.read') ? (
                <Link href={`/customers/${m.customer.id}`} className="text-brand hover:underline">
                  {m.customer.name}
                </Link>
              ) : (
                m.customer.name
              )}
            </Row>
          )}
          {ref && (
            <Row label={t('detail.ref')}>
              <Link href={ref} className="inline-flex items-center gap-1 text-brand hover:underline">
                {t('detail.openRef')}
                <ExternalLink className="size-3.5" aria-hidden />
              </Link>
            </Row>
          )}
          <Row label={t('col.attempts')}>{m.attempts}</Row>
          {m.sentAt && <Row label={t('detail.sentAt')}>{d.dateTime(m.sentAt)}</Row>}
          {m.deliveredAt && <Row label={t('detail.deliveredAt')}>{d.dateTime(m.deliveredAt)}</Row>}
          {m.channel === 'SMS' && m.segments > 0 && <Row label={t('detail.segments')}>{t('segments', { count: m.segments })}</Row>}
          {m.provider && <Row label={t('detail.provider')}>{m.provider}</Row>}
          {m.attachments.length > 0 && <Row label={t('detail.attachments')}>{t('detail.attachmentCount', { count: m.attachments.length })}</Row>}
          {m.resendOfId && (
            <Row label={t('detail.resendOf')}>
              <Link href={`/messages/${m.resendOfId}`} className="text-brand hover:underline">
                {t('detail.openOriginal')}
              </Link>
            </Row>
          )}
        </dl>
      </Card>

      <Card>
        <CardHeader title={t('detail.content')} />
        <div className="flex flex-col gap-2 p-5">
          {m.subject && <p className="font-medium">{m.subject}</p>}
          <p className="text-sm whitespace-pre-wrap">{m.body}</p>
        </div>
      </Card>

      {resendable && (
        <Card>
          <CardHeader icon={<RotateCw />} title={t('detail.resendTitle')} />
          <div className="p-5">
            <ResendButton m={m} />
          </div>
        </Card>
      )}
    </div>
  );
}
