'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, UserX, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { DELETION_TONE, type DeletionRequestRow } from '@/lib/account-deletion';
import { cn } from '@/lib/cn';
import { MobileTabSelect } from '@/components/ui/mobile-filters';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { LoadError } from '@/components/ui/load-error';

const TABS = ['OPEN', 'DONE', 'REJECTED', 'ALL'] as const;
type Tab = (typeof TABS)[number];

/** Sonuçlandırma: "Silindi" (arşiv akışı ofiste ayrıca yapılır) veya "Reddedildi"; not isteğe bağlı. */
function ResolveDialog({ row, status, onClose, onDone }: { row: DeletionRequestRow; status: 'DONE' | 'REJECTED'; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('accountDeletion.office');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      icon={status === 'DONE' ? <Check /> : <X />}
      title={t(`resolveTitle.${status}`)}
      description={t(`resolveText.${status}`, { name: row.user ? fullName(row.user) : '—' })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await post(`/account-deletion-requests/${row.id}/resolve`, { status, note: note.trim() });
                toast.success(t('resolved'));
                onDone();
                onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t(`resolve.${status}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {status === 'DONE' && <Alert tone="warning">{t('doneInfo')}</Alert>}
        <Field label={t('note')} hint={tc('optional')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * Aşama 14 (mimari M.6): personelin "hesabımı sil" talepleri. Çalışan kaydı yasal saklama süreleri nedeniyle hemen
 * silinmez; ofis talebi görür, kişiyi mevcut arşiv akışıyla pasife alır ve talebi sonuçlandırır. İzin: user.archive.
 */
export default function AccountDeletionRequestsPage() {
  const t = useTranslations('accountDeletion.office');
  const d = useDate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('OPEN');
  const [resolving, setResolving] = useState<{ row: DeletionRequestRow; status: 'DONE' | 'REJECTED' } | null>(null);
  const q = useQuery({ queryKey: ['account-deletion-requests', tab], queryFn: () => api<DeletionRequestRow[]>(`/account-deletion-requests?status=${tab}`) });
  const rows = q.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<UserX />} title={t('title')} description={t('description')} />
      <Card>
        <div className="border-b border-line p-3 lg:hidden">
          <MobileTabSelect label={t('tabs')} value={tab} onChange={setTab} className="w-full max-w-none" tabs={TABS.map((k) => ({ key: k, label: t(`tab.${k}`) }))} />
        </div>
        <div className="overflow-x-auto border-b border-line p-3 max-lg:hidden">
          <div className="flex w-max gap-1 rounded-lg bg-canvas p-1" role="tablist" aria-label={t('tabs')}>
            {TABS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn('flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}
              >
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>
        </div>
        {q.isError && q.data && <LoadError compact error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />}
        {q.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : q.isError && !q.data ? (
          <LoadError error={q.error} retrying={q.isFetching} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<UserX />} title={t('empty')} description={tab === 'OPEN' || tab === 'ALL' ? t('emptyHint') : undefined} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 basis-60">
                  <span className="flex flex-wrap items-center gap-2">
                    {r.user ? (
                      <Link href={`/users/${r.user.id}`} className="font-medium text-brand hover:underline">
                        {fullName(r.user)}
                      </Link>
                    ) : (
                      <span className="font-medium">—</span>
                    )}
                    <Badge tone={DELETION_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
                    {r.user?.archivedAt && <Badge>{t('archived')}</Badge>}
                  </span>
                  <span className="mt-0.5 block text-[0.8125rem] text-muted">
                    {t('requestedAt', { time: d.dateTime(r.createdAt) })} · {t(`source.${r.source}`)}
                  </span>
                  {r.status !== 'OPEN' && (
                    <span className="block text-[0.8125rem] text-muted">
                      {t('handled', { name: r.handledBy ? fullName(r.handledBy) : '—', time: d.dateTime(r.handledAt) })}
                      {r.note ? ` · ${r.note}` : ''}
                    </span>
                  )}
                </span>
                {r.status === 'OPEN' && (
                  <span className="flex w-full gap-2 sm:w-auto">
                    <Button className="h-11 flex-1 sm:h-9 sm:flex-none" size="sm" onClick={() => setResolving({ row: r, status: 'DONE' })}>
                      <Check className="size-4" aria-hidden />
                      {t('resolve.DONE')}
                    </Button>
                    <Button className="h-11 flex-1 sm:h-9 sm:flex-none" size="sm" variant="secondary" onClick={() => setResolving({ row: r, status: 'REJECTED' })}>
                      <X className="size-4" aria-hidden />
                      {t('resolve.REJECTED')}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {resolving && (
        <ResolveDialog
          row={resolving.row}
          status={resolving.status}
          onClose={() => setResolving(null)}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ['account-deletion-requests'] });
            // Menüdeki "Onaylar" sayısı hemen düşsün (denetim 24.12, web-kod-16).
            void qc.invalidateQueries({ queryKey: ['approval-inbox'] });
          }}
        />
      )}
    </div>
  );
}
