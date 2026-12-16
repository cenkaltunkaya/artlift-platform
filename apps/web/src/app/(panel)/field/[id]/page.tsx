'use client';
import { unansweredItems, type Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, FileText, HandCoins, Navigation } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { ChecklistEditor } from '@/components/maintenance/checklist';
import { CompleteBar, ManagerCard, managerReady, NoteCard, PartsCard, PhotosCard } from '@/components/field/form-parts';
import { MaintenanceStatusBadge } from '@/components/maintenance/status';
import { BackLink } from '@/components/registry/back-link';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button, LinkButton, buttonClass } from '@/components/ui/button';
import { Alert, Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { completeOrQueue, loadDraft, saveDraft, type Draft, type MaintenanceDetail, elevatorLabel } from '@/lib/maintenance';
import { useCan, useMe } from '@/lib/session';

function Form({ m }: { m: MaintenanceDetail }) {
  const t = useTranslations('field.form');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [draft, setDraft] = useState<Draft>(() => loadDraft(m.id));
  const [storageFull, setStorageFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const checklist = (m.checklist ?? []) as Checklist;
  const missing = unansweredItems(checklist, draft.answers);
  const total = checklist.reduce((a, g) => a + g.items.length, 0);

  // Her değişiklik telefona yazılır: uygulama kapansa veya çekim gitse de form kaybolmaz.
  useEffect(() => {
    setStorageFull(!saveDraft(m.id, draft));
  }, [m.id, draft]);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const ready = missing.length === 0 && managerReady(draft);

  const finish = async () => {
    setBusy(true);
    try {
      const r = await completeOrQueue(m.id, draft, elevatorLabel(m.elevator));
      void qc.invalidateQueries({ queryKey: ['maintenance'] });
      if (r.queued) toast.warning(t('queued'));
      else toast.success(t('done', { number: r.number ?? '' }));
      router.replace(r.queued ? '/field' : `/field/${m.id}`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-24">
      {dialog}
      <section aria-labelledby="checklist-title">
        <div className="mb-2 flex items-end justify-between gap-2">
          <h2 id="checklist-title" className="text-base font-semibold">
            {t('checklist')}
          </h2>
          <span className={missing.length ? 'text-sm text-muted' : 'text-sm font-medium text-success'}>{t('progress', { done: total - missing.length, total })}</span>
        </div>
        <ChecklistEditor checklist={checklist} answers={draft.answers} onChange={(answers) => update({ answers })} />
      </section>
      <PartsCard draft={draft} update={update} />
      <PhotosCard draft={draft} update={update} storageFull={storageFull} />
      <NoteCard draft={draft} update={update} />
      <ManagerCard draft={draft} update={update} manager={{ name: m.elevator.building.managerName ?? null, phone: m.elevator.building.managerPhone ?? null }} />
      <CompleteBar
        ready={ready}
        busy={busy}
        hint={missing.length ? t('missing', { count: missing.length }) : t('needManager')}
        onComplete={() => confirm({ title: t('complete'), description: t('completeConfirm'), confirmLabel: t('complete'), run: finish })}
      />
    </div>
  );
}

export default function FieldMaintenancePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('field');
  const me = useMe();
  const can = useCan();
  const d = useDate();
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const q = useQuery({ queryKey: ['maintenance', id], queryFn: () => api<MaintenanceDetail>(`/maintenance/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/field" className="text-brand hover:underline">{t('title')}</Link>} />;
  const m = q.data;
  const b = m.elevator.building;
  const mineActive = m.status === 'IN_PROGRESS' && m.performedBy?.id === me.user.id;

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div>
        <BackLink href="/field">{t('title')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight">
          {elevatorLabel(m.elevator)}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{m.elevator.code}</span>·<span>{b.customer.name}</span>
          <MaintenanceStatusBadge status={m.status} />
        </p>
      </div>
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Clock className="size-5 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-muted">{t('startedAt')}</p>
          <p className="font-medium tabular-nums">{d.dateTime(m.startedAt)}</p>
        </div>
        {b.latitude !== null && b.longitude !== null && (
          <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium text-brand">
            <Navigation className="size-4" aria-hidden />
            {t('directions')}
          </a>
        )}
        {mineActive && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              confirm({
                title: t('active.cancel'),
                description: t('active.cancelConfirm'),
                confirmLabel: t('active.cancel'),
                danger: true,
                run: async () => {
                  try {
                    await post(`/maintenance/${id}/cancel`);
                    void qc.invalidateQueries({ queryKey: ['maintenance'] });
                    router.replace('/field');
                  } catch (e) {
                    toast.error(errorText(e));
                  }
                },
              })
            }
          >
            {t('active.cancel')}
          </Button>
        )}
      </Card>
      {m.locationStatus === 'FAR' && <Alert tone="warning">{t('scan.far', { distance: m.distanceM ?? 0 })}</Alert>}
      {can('payment.collect') && (mineActive || (m.status === 'COMPLETED' && m.performedBy?.id === me.user.id)) && (
        <LinkButton href={`/field/payments/new?maintenanceId=${m.id}`} variant="secondary" className="h-12 w-full">
          <HandCoins className="size-5" aria-hidden />
          {t('collectPayment')}
        </LinkButton>
      )}

      {mineActive ? (
        <Form m={m} />
      ) : m.status === 'COMPLETED' ? (
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          <CheckCircle2 className="size-10 text-success" aria-hidden />
          <p className="font-semibold">{t('completed', { number: m.number ?? '' })}</p>
          <p className="text-sm text-muted">{d.dateTime(m.completedAt)}</p>
          <a href={`/api/v1/maintenance/${m.id}/pdf`} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary' })}>
            <FileText className="size-4" aria-hidden />
            {t('pdf')}
          </a>
        </Card>
      ) : (
        <Alert tone="warning">{t('notYours')}</Alert>
      )}
    </div>
  );
}
