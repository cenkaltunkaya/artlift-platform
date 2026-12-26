'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, Clock, FileText, Search, Siren, TriangleAlert, UserRound, Zap } from 'lucide-react';
import { ElevatorIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { offlineToast } from '@/lib/offline';
import { FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { TechnicianSelect } from '@/components/faults/assign-picker';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { FormSteps } from '@/components/ui/accordion';
import { Alert, Card, FormActions, FormSection, PageHeader, Skeleton } from '@/components/ui/misc';
import { allowLeave, useUnsavedGuard } from '@/lib/unsaved';
import { api, ApiError } from '@/lib/api';
import { isNetworkError, packageElevators, submitAction } from '@/lib/field-actions';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import type { FaultRow } from '@/lib/faults';
import { elevatorLabel } from '@/lib/maintenance';
import { useCan, useMe } from '@/lib/session';
import type { Customer, Elevator, Page } from '@/lib/types';

function NewFault() {
  const t = useTranslations('faults.form');
  const tc = useTranslations('common');
  const to = useTranslations('offline');
  const can = useCan();
  // Ar-Ge tur 8 (22.12): teknisyen (ASSIGNED) listeye göz atmaz; en az 2 harf yazınca arar (sunucu da bunu ister).
  const scoped = useMe().dataScope === 'ASSIGNED';
  const router = useRouter();
  const officeView = can('fault.read');
  const backHref = officeView ? '/faults' : '/field/faults';
  /** Atama yetkisi olmayan teknisyen açtığı arızaya kendisi atanır (sunucu da aynı kuralı uygular). */
  const selfAssign = !can('fault.assign') && can('fault.claim');
  const qc = useQueryClient();
  const params = useSearchParams();
  const errorText = useErrorText();
  const d = useDate();
  const [elevatorId, setElevatorId] = useState(params.get('elevator') ?? '');
  // Cari sayfasından gelince asansör araması carinin adıyla dolu açılır.
  const [q, setQ] = useState(params.get('q') ?? '');
  const query = useDeferredValue(q.trim());
  const [description, setDescription] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [reporterPhone, setReporterPhone] = useState('');
  // 34. tur: öncelik tek seçim (Normal / Acil / Mahsur); mahsur eski "trapped" işaretidir.
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const trapped = priority === 'TRAPPED';
  const [notWorking, setNotWorking] = useState(true);
  const [assigneeId, setAssigneeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  // Yazılan arıza varken sayfadan çıkışta sorulur (denetim 24.12, web-kod-07).
  useUnsavedGuard(!busy && (description !== '' || internalNote !== '' || reporterName !== '' || reporterPhone !== ''));

  const selected = useQuery({ queryKey: ['elevator', elevatorId], queryFn: () =>
      // Çekim yokken asansör telefondaki saha paketinden gelir (kişinin kendi asansörleri).
      api<Elevator>(`/elevators/${elevatorId}`).catch(async (e) => {
        const hit = isNetworkError(e) ? (await packageElevators('').catch(() => [])).find((x) => x.id === elevatorId) : null;
        if (!hit) throw e;
        return hit as unknown as Elevator;
      }),
    enabled: !!elevatorId,
  });
  const search = useQuery({
    queryKey: ['elevator-pick', query],
    queryFn: () =>
      api<Page<Elevator>>(`/elevators?limit=8${query ? `&q=${encodeURIComponent(query)}` : ''}`).catch(async (e) => {
        if (!isNetworkError(e)) throw e;
        const items = (await packageElevators(query)).slice(0, 8) as unknown as Elevator[];
        return { items, total: items.length } as unknown as Page<Elevator>;
      }),
    enabled: !elevatorId && (!scoped || query.length >= 2),
  });
  const noElevator = !elevatorId && search.isSuccess && search.data.items.length === 0;
  // Asansör bulunamazsa aynı aramayla cari aranır: cari kayıtlı ama asansörü yoksa yol gösterilir.
  const customers = useQuery({
    queryKey: ['customer-pick', query],
    queryFn: () => api<Page<Customer>>(`/customers?limit=5${query ? `&q=${encodeURIComponent(query)}` : ''}`),
    enabled: noElevator && can('customer.read'),
  });
  const missing = [!elevatorId && t('missing.elevator'), description.trim().length < 3 && t('missing.description')].filter(Boolean).join(' ');
  // 33. tur (kullanıcı denemesi): aynı asansöre 4. kez arıza açılıyordu; açık arıza varsa önce o gösterilir.
  const open = useQuery({
    queryKey: ['faults', 'open-on-elevator', elevatorId],
    queryFn: () => api<{ items: FaultRow[] }>(`/faults?tab=open&elevatorId=${elevatorId}&limit=5`),
    enabled: !!elevatorId && can('fault.read'),
  });
  const openFaults = open.data?.items ?? [];

  const save = async () => {
    setBusy(true);
    setFields({});
    try {
      // Tekil kimlikle gider: çekim yoksa telefonda bekler, internet gelince tek arıza açılır (numarayı sunucu verir).
      const res = await submitAction<{ id: string; number: string; status: string }>({
        kind: 'faultCreate',
        path: '/faults',
        body: { elevatorId, description, internalNote, reporterName, reporterPhone, trapped, urgent: priority === 'URGENT', notWorking, assigneeId: assigneeId || null },
        label: [selected.data ? elevatorLabel(selected.data) : '', description.trim().slice(0, 80)].filter(Boolean).join(' · '),
        refId: elevatorId,
      });
      allowLeave();
      if (res.queued) {
        offlineToast(to('faultQueued'));
        router.replace(officeView ? '/faults' : '/field/faults');
        return;
      }
      const r = res.result;
      toast.success(t(`created.${r.status === 'OPEN' ? 'pool' : 'assigned'}`, { number: r.number }));
      void qc.invalidateQueries({ queryKey: ['faults'] });
      // Ofis listesini göremeyen (teknisyen) kendi arıza sayfasına gider; "yetkiniz yok" ekranına düşmez (saha 19.12, hata 12).
      router.replace(officeView ? `/faults/${r.id}` : `/field/faults/${r.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setFields(e.body.fields);
      else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={backHref}>{officeView ? t('back') : t('backField')}</BackLink>
        <PageHeader icon={<TriangleAlert />} title={t('title')} description={t('description')} />
      </div>
      <Card>
        {/* Telefonda adım adım: asansör → arıza → bildiren (Cenk 20.12); geniş ekranda tek sayfa. */}
        <FormSteps
          validate={(_, step) =>
            step === 'fa-elevator' ? (!!elevatorId || t('missing.elevator')) : step === 'fa-fault' ? (description.trim().length >= 3 || t('missing.description')) : true
          }
        >
        <FormSection id="fa-elevator" icon={<ElevatorIcon />} title={t('sectionElevator')} description={t('sectionElevatorHint')}>
        <Field label={t('elevator')} error={fields.elevatorId}>
          {(id) =>
            elevatorId && selected.data ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand/40 bg-brand-soft/50 px-3 py-2">
                <span>
                  <span className="font-medium">{elevatorLabel(selected.data)}</span>
                  <span className="ms-2 font-mono text-note text-muted">{selected.data.code}</span>
                  <span className="block text-note text-muted">{selected.data.building.customer.name}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => setElevatorId('')}>
                  {t('change')}
                </Button>
              </div>
            ) : (
              <div
                className="flex flex-col gap-2"
                // Ok tuşlarıyla sonuçlar arasında gezilir; en üstte yukarı ok arama kutusuna döner (hiz-erisilebilirlik-16).
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('ul button')];
                  if (!items.length) return;
                  e.preventDefault();
                  const next = items.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
                  if (next < 0) e.currentTarget.querySelector<HTMLElement>('input')?.focus();
                  else items[Math.min(next, items.length - 1)]!.focus();
                }}
              >
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                  <Input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('elevatorSearch')} className="ps-9" autoComplete="off" />
                </div>
                {noElevator && (
                  <div className="flex flex-col gap-2 rounded-lg border border-dashed border-line px-3 py-3 text-sm" role="status">
                    <p className="font-medium">{query ? t('noElevator.search') : t('noElevator.none')}</p>
                    <p className="text-muted">{t('noElevator.hint')}</p>
                    {!!customers.data?.items.length && (
                      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                        {customers.data.items.map((c) => (
                          <li key={c.id}>
                            <Link href={`/customers/${c.id}`} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-canvas">
                              <span>
                                <span className="font-medium">{c.name}</span>
                                <span className="block text-note text-muted">{t('noElevator.counts', { buildings: c.buildingCount, elevators: c.elevatorCount })}</span>
                              </span>
                              <span className="flex items-center gap-1 text-note text-brand">
                                {t('noElevator.open')}
                                <ChevronRight className="size-4" aria-hidden />
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    {can('elevator.create') && (
                      <Link href="/elevators/new" className="self-start text-brand underline-offset-2 hover:underline">
                        {t('noElevator.add')}
                      </Link>
                    )}
                  </div>
                )}
                {/* İlk liste gelene kadar yeri ayrılır: sonuçlar gelince alttaki bölümler aşağı kaymaz (hiz-erisilebilirlik-07). */}
                {search.isLoading && !q && <Skeleton className="h-64 rounded-lg" />}
                <ul className={cn('max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line', !search.data?.items.length && 'hidden')}>
                  {search.data?.items.map((e) => (
                    <li key={e.id}>
                      <button type="button" onClick={() => setElevatorId(e.id)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-canvas">
                        <span>
                          <span className="font-medium">{elevatorLabel(e)}</span>
                          <span className="block text-note text-muted">{[e.code, e.building.customer.name, e.building.region].filter(Boolean).join(' · ')}</span>
                        </span>
                        <RunStateBadge state={e.runState} hideWorking />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          }
        </Field>
        {openFaults.length > 0 && (
          <div role="alert" data-testid="open-fault-warning" className="mt-4 rounded-xl border border-warning/40 bg-warning-soft p-4">
            <p className="flex items-start gap-2 font-semibold text-ink">
              <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
              {t('openWarning.title', { count: openFaults.length })}
            </p>
            <p className="mt-1 text-note text-muted">{t('openWarning.text')}</p>
            <ul className="mt-3 flex flex-col gap-1.5">
              {openFaults.map((f) => (
                <li key={f.id}>
                  <Link href={`/faults/${f.id}`} className="flex items-center gap-3 rounded-lg bg-surface px-3 py-2 ring-1 ring-line transition-colors hover:ring-brand">
                    {f.trapped && <Siren className="size-4 shrink-0 text-danger" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-medium">{f.description || f.number}</span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {[f.number, f.assignee ? fullName(f.assignee) : t('openWarning.pool'), d.relative(f.createdAt)].join(' · ')}
                      </span>
                    </span>
                    <FaultStatusBadge status={f.status} />
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        </FormSection>

        <FormSection id="fa-fault" icon={<FileText />} title={t('sectionFault')} description={t('sectionFaultHint')}>
        <div className="flex flex-col gap-4">
        <PriorityPicker value={priority} onChange={setPriority} />

        <Field label={t('descriptionLabel')} error={fields.description} hint={t('descriptionHint')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('descriptionPlaceholder')} />}
        </Field>
        {/* Gizlilik turu: ofisin iç notu ayrı alanda; müşteri tarafına ve forma hiç gitmez. */}
        <Field label={t('internalNoteLabel')} error={fields.internalNote} hint={t('internalNoteHint')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={internalNote} onChange={(e) => setInternalNote(e.target.value)} placeholder={t('internalNotePlaceholder')} />}
        </Field>
        <Checkbox label={t('notWorking')} checked={notWorking} onChange={(e) => setNotWorking(e.target.checked)} />
        {trapped && <Alert>{t('trappedWarning')}</Alert>}
        </div>
        </FormSection>

        <FormSection id="fa-reporter" icon={<UserRound />} title={t('sectionReporter')} description={t('sectionReporterHint')}>
        <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('reporterName')}>{(id) => <Input id={id} value={reporterName} onChange={(e) => setReporterName(e.target.value)} autoComplete="off" />}</Field>
          <Field label={t('reporterPhone')} error={fields.reporterPhone}>
            {(id, d) => <Input id={id} aria-describedby={d} type="tel" dir="ltr" value={reporterPhone} onChange={(e) => setReporterPhone(e.target.value)} />}
          </Field>
        </div>
        {selfAssign && <Alert tone="brand">{t('selfAssigned')}</Alert>}
        {can('fault.assign') && (
          <Field label={t('assignee')} hint={t('assigneeHint')}>
            {(id, d) => (
              <TechnicianSelect id={id} describedBy={d} value={assigneeId} onChange={setAssigneeId} emptyLabel={t('pool')} withOnCall title={t('assignee')} />
            )}
          </Field>
        )}
        </div>
        </FormSection>
        <FormActions
          earlyFrom="fa-fault"
          early={
            // Telefonda 3. adım (bildiren kişi, teknisyen) isteğe bağlı: 2. adımdan doğrudan kaydedilebilir.
            <Button loading={busy} disabled={!elevatorId || description.trim().length < 3} onClick={save} variant={trapped ? 'danger' : 'primary'}>
              <Check className="size-4" aria-hidden />
              {t('submit')}
            </Button>
          }
        >
          {missing && <p className="me-auto text-note text-muted">{missing}</p>}
          <Link href={backHref} className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-muted hover:bg-canvas hover:text-ink">
            {tc('cancel')}
          </Link>
          <Button loading={busy} disabled={!elevatorId || description.trim().length < 3} onClick={save} variant={trapped ? 'danger' : 'primary'}>
            <Check className="size-4" aria-hidden />
            {t('submit')}
          </Button>
        </FormActions>
        </FormSteps>
      </Card>
    </div>
  );
}

export default function NewFaultPage() {
  return (
    <Suspense>
      <NewFault />
    </Suspense>
  );
}

type Priority = 'NORMAL' | 'URGENT' | 'TRAPPED';
const PRIORITIES: { value: Priority; icon: typeof Siren; on: string; idle: string }[] = [
  { value: 'NORMAL', icon: Clock, on: 'border-brand bg-brand-soft text-ink ring-2 ring-brand/30', idle: 'text-muted' },
  { value: 'URGENT', icon: Zap, on: 'border-warning bg-warning-soft text-ink ring-2 ring-warning/40', idle: 'text-warning' },
  { value: 'TRAPPED', icon: Siren, on: 'border-danger bg-danger text-white ring-2 ring-danger/30', idle: 'text-danger' },
];

/** 34. tur (kullanıcı denemesi): ofis "acil ama mahsur değil" diyemiyordu. Üç seçenekli öncelik. */
function PriorityPicker({ value, onChange }: { value: Priority; onChange: (v: Priority) => void }) {
  const t = useTranslations('faults.form.priority');
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium text-ink">{t('label')}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {PRIORITIES.map((p) => {
          const active = value === p.value;
          const Icon = p.icon;
          return (
            <label
              key={p.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg border border-line px-3 py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand',
                active ? p.on : 'hover:bg-canvas',
              )}
            >
              <input type="radio" name="priority" value={p.value} checked={active} onChange={() => onChange(p.value)} className="sr-only" />
              <Icon className={cn('mt-0.5 size-5 shrink-0', active ? '' : p.idle)} aria-hidden />
              <span className="font-semibold">
                {t(p.value)}
                <span className={cn('block text-note font-normal', active && p.value === 'TRAPPED' ? 'text-white/90' : 'text-muted')}>{t(`${p.value}Hint`)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
