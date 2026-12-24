'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, use, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Avatar } from '@/components/ui/avatar';
import { AwaitingPartsBadge, RunStateBadge } from '@/components/faults/badges';
import { CallCompany } from '@/components/portal/call-company';
import { FaultStageText, FaultTimeline } from '@/components/portal/fault-progress';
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
import { PdfButton } from '@/components/pdf-actions';

const QUICK_PROBLEMS = ['door', 'level', 'noise', 'stopped', 'light', 'button'] as const;

function ReportFault({ elevatorId, open }: { elevatorId: string; open: boolean }) {
  const t = useTranslations('portal.report');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [show, setShow] = useState(open);
  const [description, setDescription] = useState('');
  const [trapped, setTrapped] = useState(false);
  /** "Asansör şu an çalışıyor mu?" (saha 19.12, hata 13): cevap seçilmeden gönderilmez; mahsurda sorulmaz. */
  const [working, setWorking] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  /** guvenlik-03: açık arıza varken yeni kayıt açılmaz; not mevcut kayda eklenir. */
  const [existing, setExisting] = useState(false);
  /** ekran-portal-11: düğme hep basılır; eksik varsa ilgili soruya kaydırılıp kırmızı uyarı gösterilir. */
  const [missing, setMissing] = useState<{ what?: boolean; working?: boolean }>({});
  const whatRef = useRef<HTMLDivElement>(null);
  const workingRef = useRef<HTMLDivElement>(null);

  if (sent)
    return (
      <Card className="flex flex-col gap-3 p-5">
        <Alert tone="success">{t(existing ? 'sentExisting' : 'sentNext', { number: sent })}</Alert>
        <CallCompany label={t('sentCall')} />
      </Card>
    );
  if (!show)
    return (
      <Button className="h-12" onClick={() => setShow(true)}>
        <Siren className="size-4" aria-hidden />
        {t('button')}
      </Button>
    );
  const submit = async () => {
    const miss = trapped ? {} : { what: description.trim().length < 3, working: working === null };
    setMissing(miss);
    if (miss.what || miss.working) {
      const el = (miss.what ? whatRef : workingRef).current;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.querySelector<HTMLElement>('textarea, button')?.focus({ preventScroll: true });
      return;
    }
    setBusy(true);
    try {
      const r = await post<{ number: string; existing?: boolean; merged?: boolean }>('/portal/faults', { elevatorId, description, trapped, ...(trapped ? {} : { working }) });
      setExisting(r.existing === true || r.merged === true);
      setSent(r.number);
      void qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Hazır seçenek: dokununca kutuya yazılır, yeniden dokununca çıkar (F3). Mahsurda yazı zorunlu değil (F2).
  const toggleQuick = (text: string, key: (typeof QUICK_PROBLEMS)[number]) => {
    const parts = description.split(/,\s*/).map((x) => x.trim()).filter(Boolean);
    const adding = !parts.includes(text);
    setDescription((adding ? [...parts, text] : parts.filter((x) => x !== text)).join(', '));
    setMissing((m) => ({ ...m, what: false }));
    // "Hiç çalışmıyor" seçilince "çalışıyor mu?" sorusu kendiliğinden "Hayır" olur (kişi isterse değiştirir).
    if (adding && key === 'stopped') {
      setWorking(false);
      setMissing((m) => ({ ...m, working: false }));
    }
  };
  return (
    <Card>
      <CardHeader icon={<Siren />} title={t('title')} description={t('description')} />
      <div className="flex flex-col gap-4 p-5">
        <button
          type="button"
          role="switch"
          aria-checked={trapped}
          onClick={() => setTrapped(!trapped)}
          className={cn('flex min-h-14 items-center gap-3 rounded-xl border px-4 py-3 text-start font-semibold', trapped ? 'border-danger bg-danger text-white' : 'border-line')}
        >
          <Siren className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {t('trapped')}
            <span className={cn('block text-[13px] font-normal', trapped ? 'text-white/85' : 'text-muted')}>{t('trappedHint')}</span>
          </span>
        </button>
        {trapped && <CallCompany urgent />}
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium" id="quick-problems">
            {t('quickTitle')}
          </span>
          <div role="group" aria-labelledby="quick-problems" className="flex flex-wrap gap-2">
            {QUICK_PROBLEMS.map((k) => {
              const text = t(`quick.${k}`);
              const on = description.split(/,\s*/).includes(text);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleQuick(text, k)}
                  className={cn('min-h-11 rounded-full border px-4 text-sm font-medium transition-colors', on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-ink hover:border-brand/40')}
                >
                  {text}
                </button>
              );
            })}
          </div>
        </div>
        <div ref={whatRef}>
          <Field label={trapped ? t('whatOptional') : t('what')}>
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                value={description}
                aria-invalid={!trapped && missing.what ? true : undefined}
                aria-describedby={!trapped && missing.what ? 'what-missing' : undefined}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setMissing((m) => ({ ...m, what: false }));
                }}
                placeholder={t('placeholder')}
              />
            )}
          </Field>
          {!trapped && missing.what && (
            <p id="what-missing" role="alert" className="mt-1.5 text-sm font-medium text-danger">
              {t('missingWhat')}
            </p>
          )}
        </div>
        {!trapped && (
          <div ref={workingRef} className={cn('flex flex-col gap-2', missing.working && '-m-2 rounded-xl border border-danger p-2')}>
            <span className="text-sm font-medium" id="working-question">
              {t('workingQuestion')}
            </span>
            <div role="radiogroup" aria-labelledby="working-question" className="grid grid-cols-2 gap-2">
              {([true, false] as const).map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  role="radio"
                  aria-checked={working === v}
                  onClick={() => {
                    setWorking(v);
                    setMissing((m) => ({ ...m, working: false }));
                  }}
                  className={cn(
                    'min-h-12 rounded-xl border px-4 text-[15px] font-medium transition-colors',
                    working === v ? (v ? 'border-brand bg-brand-soft text-brand-strong' : 'border-danger bg-danger-soft text-danger') : 'border-line hover:border-brand/40',
                  )}
                >
                  {v ? t('workingYes') : t('workingNo')}
                </button>
              ))}
            </div>
            {missing.working && (
              <p role="alert" className="text-sm font-medium text-danger">
                {t('missingWorking')}
              </p>
            )}
            <span className="text-[13px] text-muted">{t('workingHint')}</span>
          </div>
        )}
        <Button className="h-12 text-base" loading={busy} variant={trapped ? 'danger' : 'primary'} onClick={submit}>
          {trapped ? t('submitTrapped') : t('submit')}
        </Button>
      </div>
    </Card>
  );
}

/** Arıza satırı: ne olduğu ve hangi adımda; dokununca zaman çizelgesi ve servis formu açılır (F6, F7). */
function PortalFaultRow({ f, awaitingLabel }: { f: PortalElevatorDetail['faults'][number]; awaitingLabel: string }) {
  const t = useTranslations('portal');
  const tf = useTranslations('faults');
  const d = useDate();
  const [open, setOpen] = useState(false);
  return (
    <li className={cn(f.trapped && f.status !== 'RESOLVED' && 'bg-danger-soft/50')}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-3 px-5 py-3 text-start hover:bg-canvas/60">
        <span className="min-w-0 flex-1">
          <span className="flex items-start gap-1.5 text-sm font-medium">
            {f.trapped && <Siren className="mt-0.5 size-4 shrink-0 text-danger" aria-label={tf('flag.trapped')} />}
            <span className="line-clamp-2 break-words">{f.description || (f.trapped ? t('trappedNoText') : t('faultNoText'))}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
            <FaultStageText fault={f} />
            {f.awaitingParts && f.status !== 'RESOLVED' && <AwaitingPartsBadge label={awaitingLabel} />}
            <span className="text-muted">{d.dateTime(f.createdAt)}</span>
            <span className="font-mono text-[11px] text-muted">{f.number}</span>
          </span>
        </span>
        <ChevronDown className={cn('mt-1 size-4 shrink-0 text-muted transition-transform', open && 'rotate-180 text-brand')} aria-hidden />
      </button>
      {open && (
        <div className="flex flex-col gap-4 px-5 pt-1 pb-4">
          <FaultTimeline fault={f} />
          {/* Sakin görünürlüğü (19.12.2026): tüm müşteri rolleri giderilmiş arızanın formunu açar (sakinde adlar kısaltılır). */}
          {f.status === 'RESOLVED' && (
            <PdfButton className="h-11 self-start" url={`/api/v1/portal/faults/${f.id}/pdf`} filename={`${f.number}-servis-formu.pdf`} label={t('serviceForm')} />
          )}
        </div>
      )}
    </li>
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
      {/* ekran-portal-13: bilgisayarda solda form (okunur genişlikte), sağda arıza/bakım geçmişi; telefonda alt alta. */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,45rem)_minmax(18rem,1fr)] lg:items-start" data-testid="portal-elevator-cols">
        {can('portal.report') && (
          <div className="flex flex-col lg:col-start-1">
            <ReportFault elevatorId={e.id} open={params.get('report') === '1'} />
          </div>
        )}
      <div className={cn('flex flex-col gap-6 lg:col-start-2 lg:row-start-1', can('portal.report') ? 'lg:row-span-2' : 'lg:col-span-2 lg:col-start-1 lg:grid lg:grid-cols-2')}>
        <Card>
          <CardHeader title={t('faults')} />
          {e.faults.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted">{t('noFaults')}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {e.faults.map((f) => (
                <PortalFaultRow key={f.id} f={f} awaitingLabel={t('awaitingParts')} />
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
                  {/* Bakımı yapan teknisyen: fotoğrafı (varsa) ve kısaltılmış adı (23.12.2026). */}
                  {m.technician && <Avatar user={{ name: m.technician, photoUrl: m.technicianPhotoUrl }} size="md" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{d.date(m.completedAt)}</span>
                    <span className="block text-[13px] text-muted">
                      {m.number}
                      {m.faultCount > 0 ? ` · ${t('faultItems', { count: m.faultCount })}` : ''}
                      {!m.signed ? ` · ${t('unsigned')}` : ''}
                    </span>
                    {m.technician && <span className="block truncate text-[13px] text-muted">{t('timeline.doneBy', { name: m.technician })}</span>}
                  </span>
                  {/* Tüm müşteri rolleri bakım formunu açar; sakine giden formda adlar kısaltılır (19.12.2026). */}
                  <PdfButton iconOnly url={`/api/v1/portal/maintenance/${m.id}/pdf`} filename={`${m.number ?? 'bakim'}-bakim-formu.pdf`} label={t('pdf', { number: m.number ?? '' })} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {/* Arıza ve bakım müşteri için daha önemli; periyodik kontrol altta (kullanıcı denemesi 18.12). */}
        <div className={cn('min-w-0', can('portal.report') ? 'lg:col-start-1' : 'lg:col-span-2')}>
          <PortalInspectionCard elevator={e} />
        </div>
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
