'use client';
import { checklistNaDefaults, unansweredItems, type Checklist } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, CheckCircle2, Clock, HandCoins, ListChecks, Navigation, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { offlineToast } from '@/lib/offline';
import { useConfirm } from '@/components/confirm';
import { ChecklistEditor } from '@/components/maintenance/checklist';
import { CompleteBar, MANAGER_CARD_ID, ManagerCard, managerReady, NoteCard, PartsCard, PhotosCard } from '@/components/field/form-parts';
import { MaintenanceStatusBadge } from '@/components/maintenance/status';
import { BackLink } from '@/components/registry/back-link';
import { directionsUrl } from '@/components/registry/location-picker';
import { Button, LinkButton, buttonClass } from '@/components/ui/button';
import { Alert, Card, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { completeOrQueue, fetchMaintenance, useFieldDraft, type Draft, type MaintenanceDetail, type MaintenanceRow, elevatorLabel } from '@/lib/maintenance';
import { useCan, useMe } from '@/lib/session';
import { PdfButton } from '@/components/pdf-actions';

function Form({ m }: { m: MaintenanceDetail }) {
  const t = useTranslations('field.form');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const checklist = (m.checklist ?? []) as Checklist;
  // Asansörün tipine uymayan bölümler (makine daireli asansörde "Makine dairesiz ise", "Hidrolik kontrolü") "bu asansörde
  // yok" olarak hazır gelir; "Kalan maddeler uygun" bunlara dokunmaz. Teknisyenin kendi işaretlediği cevap korunur.
  const { draft, setDraft, storageFull } = useFieldDraft(m.id, 'maintenance', (d) => ({ ...d, answers: { ...checklistNaDefaults(checklist, m.elevator.driveType), ...d.answers } }));
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const missing = unansweredItems(checklist, draft.answers);
  const total = checklist.reduce((a, g) => a + g.items.length, 0);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const ready = missing.length === 0 && managerReady(draft);

  const finish = async () => {
    setBusy(true);
    try {
      const r = await completeOrQueue(m.id, draft, elevatorLabel(m.elevator));
      void qc.invalidateQueries({ queryKey: ['maintenance'] });
      if (r.queued) offlineToast(t('queued'));
      // Gönderildiyse ayrıca bildirim gösterilmez: açılan sayfadaki "Bakım tamamlandı" kartı yeter; bildirim telefonda
      // "sıradaki bakım" düğmelerinin üstünü kapatıyordu (denetim 24.12.2026, ekran-telefon-04).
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
          <span className={missing.length ? 'text-sm text-muted tabular-nums' : 'text-sm font-medium text-success tabular-nums'}>{t('progress', { done: total - missing.length, total })}</span>
        </div>
        <div aria-hidden className="mb-3 h-1.5 overflow-hidden rounded-full bg-canvas">
          <span className="block h-full rounded-full bg-success transition-[inline-size]" style={{ inlineSize: `${total ? ((total - missing.length) / total) * 100 : 0}%` }} />
        </div>
        {missing.length > 0 && (
          <div className="mb-3 grid grid-cols-2 gap-2">
            {/* Kullanıcı denemesi: önce kalanların hepsi uygun, sonra yalnız istisnalar işaretlenir. Yalnız boş maddeleri doldurur. */}
            <Button
              variant="secondary"
              size="touch"
              onClick={() => update({ answers: { ...draft.answers, ...Object.fromEntries(missing.map((id) => [id, 'OK' as const])) } })}
            >
              <CheckCheck className="size-4 text-success" aria-hidden />
              {t('restOk', { count: missing.length })}
            </Button>
            <Button variant="ghost" size="touch" className="border border-line" onClick={() => setReveal({ id: missing[0]!, n: Date.now() })}>
              <ListChecks className="size-4" aria-hidden />
              {t('gotoMissing')}
            </Button>
          </div>
        )}
        <ChecklistEditor checklist={checklist} answers={draft.answers} onChange={(answers) => update({ answers })} reveal={reveal} />
      </section>
      <PartsCard draft={draft} update={update} elevatorId={m.elevator.id} />
      <PhotosCard draft={draft} update={update} storageFull={storageFull} />
      <NoteCard draft={draft} update={update} />
      <ManagerCard draft={draft} update={update} manager={{ name: m.elevator.building.managerName ?? null, phone: m.elevator.building.managerPhone ?? null }} />
      <CompleteBar
        ready={ready}
        busy={busy}
        hint={missing.length ? t('missing', { count: missing.length }) : t('needManager')}
        hintTarget={missing.length ? undefined : MANAGER_CARD_ID}
        onComplete={() => confirm({ title: t('complete'), description: t('completeConfirm'), confirmLabel: t('complete'), run: finish })}
      />
    </div>
  );
}

/** Bakım bitince "Sıradaki" kartı (kullanıcı denemesi: her bakımdan sonra listeye dönüp kaydırıyordu). */
function NextMaintenance({ currentId }: { currentId: string }) {
  const t = useTranslations('field');
  const q = useQuery({ queryKey: ['maintenance', 'mine', '', ''], queryFn: () => api<{ items: MaintenanceRow[] }>('/maintenance/mine?') });
  const todo = (q.data?.items ?? []).filter((x) => x.status === 'PLANNED' && x.id !== currentId);
  const next = todo[0];
  if (!q.data) return null;
  if (!next)
    return (
      <Card className="flex items-center gap-3 p-4">
        <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden />
        <p className="text-sm text-muted">{t('next.none')}</p>
      </Card>
    );
  const b = next.elevator.building;
  return (
    <Card className="flex flex-col gap-3 border-brand/30 p-4" data-testid="next-maintenance">
      <div className="min-w-0">
        <p className="text-[0.8125rem] font-medium text-brand">{t('next.title', { count: todo.length })}</p>
        <p className="truncate font-semibold">{elevatorLabel(next.elevator)}</p>
        <p className="truncate text-[0.8125rem] text-muted">{[b.region, b.address].filter(Boolean).join(' · ') || b.customer.name}</p>
      </div>
      <div className={b.latitude !== null && b.longitude !== null ? 'grid grid-cols-2 gap-2' : 'grid'}>
        {b.latitude !== null && b.longitude !== null && (
          <a href={directionsUrl(b.latitude, b.longitude)} target="_blank" rel="noreferrer" className={buttonClass({ variant: 'secondary', size: 'lg' })}>
            <Navigation className="size-4" aria-hidden />
            {t('directions')}
          </a>
        )}
        <LinkButton href="/field/scan" size="lg">
          <QrCode className="size-4" aria-hidden />
          {t('next.scan')}
        </LinkButton>
      </div>
    </Card>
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
  const q = useQuery({ queryKey: ['maintenance', id], queryFn: () => fetchMaintenance(id) });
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
        <h1 className="title-record">
          {elevatorLabel(m.elevator)}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{m.elevator.code}</span>·<span>{b.customer.name}</span>
          <MaintenanceStatusBadge status={m.status} />
        </p>
      </div>
      {/* Tablet ve bilgisayarda iki sütun (denetim 24.12.2026, ekran-tablet-10): solda bakım bilgisi, sağda form. */}
      <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start md:gap-5">
      <div className="flex flex-col gap-4 max-md:contents md:sticky md:top-20">
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Clock className="size-5 text-brand" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[0.8125rem] text-muted">{t('startedAt')}</p>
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
        <LinkButton href={`/field/payments/new?maintenanceId=${m.id}`} variant="secondary" size="lg" className="w-full">
          <HandCoins className="size-5" aria-hidden />
          {t('collectPayment')}
        </LinkButton>
      )}
      </div>
      <div className="flex min-w-0 flex-col gap-4 max-md:contents">

      {mineActive ? (
        <Form m={m} />
      ) : m.status === 'COMPLETED' ? (
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          <CheckCircle2 className="size-10 text-success" aria-hidden />
          <p className="font-semibold">{t('completed', { number: m.number ?? '' })}</p>
          <p className="text-sm text-muted">{d.dateTime(m.completedAt)}</p>
          <PdfButton className="h-12 w-full" url={`/api/v1/maintenance/${m.id}/pdf`} filename={`${m.number ?? 'bakim'}-bakim-formu.pdf`} label={t('pdf')} />
        </Card>
      ) : null}
      {m.status === 'COMPLETED' && m.performedBy?.id === me.user.id && <NextMaintenance currentId={m.id} />}
      {mineActive || m.status === 'COMPLETED' ? null : (
        <Alert tone="warning">{t('notYours')}</Alert>
      )}
      </div>
      </div>
    </div>
  );
}
