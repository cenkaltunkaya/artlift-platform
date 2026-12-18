'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useState } from 'react';
import { toast } from 'sonner';
import { AwaitingPartsBadge, FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { BackLink } from '@/components/registry/back-link';
import { LabelBadge } from '@/components/registry/label-badge';
import { PortalInspectionCard } from '@/components/inspections/portal';
import { Button } from '@/components/ui/button';
import { ElevatorWorkBadge } from '@/components/work-orders/badges';
import { Field, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { elevatorLabel } from '@/lib/maintenance';
import type { PortalElevatorDetail } from '@/lib/portal';
import { useCan } from '@/lib/session';

function ReportFault({ elevatorId, open }: { elevatorId: string; open: boolean }) {
  const t = useTranslations('portal.report');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [show, setShow] = useState(open);
  const [description, setDescription] = useState('');
  const [trapped, setTrapped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  if (sent) return <Alert tone="success">{t('sent', { number: sent })}</Alert>;
  if (!show)
    return (
      <Button className="h-12" onClick={() => setShow(true)}>
        {t('button')}
      </Button>
    );
  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<{ number: string }>('/portal/faults', { elevatorId, description, trapped });
      setSent(r.number);
      void qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-4 p-5">
        <button
          type="button"
          role="switch"
          aria-checked={trapped}
          onClick={() => setTrapped(!trapped)}
          className={cn('flex items-center gap-3 rounded-lg border px-4 py-3 text-start font-semibold', trapped ? 'border-danger bg-danger text-white' : 'border-line')}
        >
          <Siren className="size-5 shrink-0" aria-hidden />
          {t('trapped')}
        </button>
        {trapped && <Alert>{t('trappedCall')}</Alert>}
        <Field label={t('what')}>{(id) => <Textarea id={id} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('placeholder')} />}</Field>
        <div className="flex justify-end">
          <Button loading={busy} disabled={description.trim().length < 3} variant={trapped ? 'danger' : 'primary'} onClick={submit}>
            {t('submit')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function ElevatorPage({ id }: { id: string }) {
  const t = useTranslations('portal');
  const tf = useTranslations('faults');
  const params = useSearchParams();
  const can = useCan();
  const d = useDate();
  const q = useQuery({ queryKey: ['portal', 'elevator', id], queryFn: () => api<PortalElevatorDetail>(`/portal/elevators/${id}`) });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/portal" className="text-brand hover:underline">{t('back')}</Link>} />;
  const e = q.data;
  // Yönetici ve görevliye `awaitingParts` alanı gelir, sakine gelmez: sakin başkasının arıza formunu göremez.
  const seesAll = e.awaitingParts !== undefined;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/portal">{t('back')}</BackLink>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {elevatorLabel(e)}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono">{e.code}</span>
          <RunStateBadge state={e.runState} />
          {e.awaitingParts && <AwaitingPartsBadge label={t('awaitingParts')} />}
          <ElevatorWorkBadge status={e.workStatus} />
          <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
        </p>
      </div>
      {can('portal.report') && <ReportFault elevatorId={e.id} open={params.get('report') === '1'} />}
      <PortalInspectionCard elevator={e} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('faults')} />
          {e.faults.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted">{t('noFaults')}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {e.faults.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-mono">{f.number}</span>
                      <FaultStatusBadge status={f.status} />
                      {f.awaitingParts && f.status !== 'RESOLVED' && <AwaitingPartsBadge label={t('awaitingParts')} />}
                      {f.trapped && <Siren className="size-4 text-danger" aria-label={tf('flag.trapped')} />}
                    </span>
                    {f.description && <span className="block truncate text-sm">{f.description}</span>}
                    <span className="block text-[13px] text-muted">{d.dateTime(f.createdAt)}</span>
                  </span>
                  {/* Sakin yalnız kendi bildirdiği arızanın formunu açar (sunucu da reddeder); yönetici/görevli hepsini. */}
                  {f.status === 'RESOLVED' && (seesAll || f.mine !== false) && (
                    <a href={`/api/v1/portal/faults/${f.id}/pdf`} target="_blank" rel="noreferrer" aria-label={t('pdf', { number: f.number })} className="text-brand">
                      <FileText className="size-5" aria-hidden />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title={t('maintenances')} />
          {e.maintenances.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted">{t('noMaintenance')}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {e.maintenances.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{d.date(m.completedAt)}</span>
                    <span className="block text-[13px] text-muted">
                      {m.number}
                      {m.faultCount > 0 ? ` · ${t('faultItems', { count: m.faultCount })}` : ''}
                      {!m.signed ? ` · ${t('unsigned')}` : ''}
                    </span>
                  </span>
                  <a href={`/api/v1/portal/maintenance/${m.id}/pdf`} target="_blank" rel="noreferrer" aria-label={t('pdf', { number: m.number ?? '' })} className="text-brand">
                    <FileText className="size-5" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function PortalElevatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <ElevatorPage id={id} />
    </Suspense>
  );
}
