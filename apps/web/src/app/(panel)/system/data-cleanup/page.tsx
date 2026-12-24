'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CleanupPreview, CleanupReason, CleanupSelection, DataCleanupScan, TestWord } from '@artlift/shared';
import { Building2, ClipboardList, Eraser, FileText, ListChecks, Package, ShieldCheck, Siren, TriangleAlert, Unlink, Users, Warehouse, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { BalanceText } from '@/components/account/parts';
import { ChainPlanList, useChainText } from '@/components/chain/linked-records';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { PasswordInput } from '@/components/password-input';
import { useMe } from '@/lib/session';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { ApiError, api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';

/** Toplu temizlikte seçilebilen gruplar (docs/01 B.5 "Toplu temizlik"). */
type SelKey = 'customerIds' | 'quoteIds' | 'workOrderIds' | 'faultIds';
type Sel = Record<SelKey, string[]>;
const EMPTY: Sel = { customerIds: [], quoteIds: [], workOrderIds: [], faultIds: [] };

/**
 * Aşama 15 (gereksinimler B.5, Karar 6; mimari 15.9): test verisi tarama listesi. YALNIZ GÖSTERİR, hiçbir şey silinmez.
 * Canlıya geçiş günü sahibin onayına sunulur. İzin `system.backup` (yalnız ana firmada; sunucu ayrıca denetler).
 */
const WORD: Record<TestWord, string> = { test: 'TEST', e2e: 'E2E', deneme: 'Deneme' };

function useReasonText() {
  const t = useTranslations('dataCleanup');
  return (r: CleanupReason) => t(`reason.${r.code}`, { field: t(`field.${r.field}`), word: r.word ? WORD[r.word] : '' });
}

/** Sıfır olmayan bağlı kayıt sayıları: "2 bina · 3 asansör". */
function CountsText({ counts }: { counts: Record<string, number> }) {
  const t = useTranslations('dataCleanup.count');
  const parts = Object.entries(counts).filter(([, n]) => n > 0);
  if (!parts.length) return <span>{t('none')}</span>;
  return <span className="ltr-nums">{parts.map(([k, n]) => t(k, { n })).join(' · ')}</span>;
}

function Row({ href, title, badges, reasons, children, select }: { href: string; title: ReactNode; badges?: ReactNode; reasons: CleanupReason[]; children?: ReactNode; select?: { checked: boolean; toggle: () => void; label: string } }) {
  const reason = useReasonText();
  return (
    <li className="flex gap-3 px-5 py-3.5">
      {select && (
        <input
          type="checkbox"
          className="mt-1 size-5 shrink-0 accent-[var(--color-brand)]"
          checked={select.checked}
          onChange={select.toggle}
          aria-label={select.label}
          data-testid="cleanup-select"
        />
      )}
      <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link href={href} className="min-w-0 text-base font-semibold break-words text-brand-strong hover:underline">
          {title}
        </Link>
        {badges}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {reasons.map((r, i) => (
          <Badge key={i} tone={r.code === 'TEXT_START' || r.code === 'FAKE_PHONE' ? 'warning' : 'neutral'} className="h-auto min-h-6 py-0.5 whitespace-normal">
            {reason(r)}
          </Badge>
        ))}
      </div>
      {children && <div className="mt-1.5 text-[0.8125rem] text-muted">{children}</div>}
      </div>
    </li>
  );
}

function Group({ id, icon: Icon, title, total, shown, children, selectAll }: { id: string; icon: LucideIcon; title: string; total: number; shown: number; children: ReactNode; selectAll?: { all: boolean; toggle: () => void } }) {
  const t = useTranslations('dataCleanup');
  return (
    <AccordionItem id={id}>
      <Card>
        <CardHeader
          icon={<Icon />}
          title={title}
          summary={t('groupCount', { n: total })}
          description={t('groupCount', { n: total })}
          actions={
            selectAll && shown > 0 ? (
              <Button size="sm" variant="secondary" onClick={selectAll.toggle} data-testid={`cleanup-select-all-${id}`}>
                <ListChecks className="size-4" aria-hidden />
                {selectAll.all ? t('bulk.clearGroup') : t('bulk.selectGroup')}
              </Button>
            ) : undefined
          }
        />
        {total === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">{t('groupEmpty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-line" aria-label={title}>
              {children}
            </ul>
            {shown < total && <p className="px-5 py-3 text-[0.8125rem] text-muted">{t('truncated', { shown, total })}</p>}
          </>
        )}
      </Card>
    </AccordionItem>
  );
}

function SummaryBox({ label, value, tone }: { label: string; value: number; tone: 'warning' | 'success' | 'neutral' }) {
  const color = tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : 'text-ink';
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-canvas px-3 py-2.5 ring-1 ring-line ring-inset">
      <span className={`text-xl font-semibold tabular-nums ${color}`}>{value}</span>
      <span className="text-[0.8125rem] text-muted">{label}</span>
    </div>
  );
}

export default function DataCleanupPage() {
  const t = useTranslations('dataCleanup');
  const d = useDate();
  const q = useQuery({ queryKey: ['system', 'data-cleanup'], queryFn: () => api<DataCleanupScan>('/system/data-cleanup/scan'), staleTime: 30_000 });
  const s = q.data;
  const archived = (a: boolean) => (a ? <Badge>{t('archived')}</Badge> : null);
  const [sel, setSel] = useState<Sel>(EMPTY);
  const [preview, setPreview] = useState(false);
  const count = sel.customerIds.length + sel.quoteIds.length + sel.workOrderIds.length + sel.faultIds.length;
  const pick = (k: SelKey, id: string, label: string) => ({
    checked: sel[k].includes(id),
    toggle: () => setSel((x) => ({ ...x, [k]: x[k].includes(id) ? x[k].filter((v) => v !== id) : [...x[k], id] })),
    label: t('bulk.selectOne', { name: label }),
  });
  const pickAll = (k: SelKey, ids: string[]) => ({
    all: ids.length > 0 && ids.every((id) => sel[k].includes(id)),
    toggle: () => setSel((x) => ({ ...x, [k]: ids.every((id) => x[k].includes(id)) ? x[k].filter((v) => !ids.includes(v)) : [...new Set([...x[k], ...ids])] })),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Eraser />} title={t('title')} description={t('description')} />
      <Alert tone="brand">{t('notice')}</Alert>
      {count > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-lg" data-testid="cleanup-bar">
          <span className="min-w-0 flex-1 text-sm font-medium whitespace-nowrap max-sm:basis-full">{t('bulk.selected', { n: count })}</span>
          <Button size="sm" variant="secondary" onClick={() => setSel(EMPTY)}>
            {t('bulk.clear')}
          </Button>
          <Button size="sm" variant="danger" onClick={() => setPreview(true)} data-testid="cleanup-preview">
            <Unlink className="size-4" aria-hidden />
            {t('bulk.preview')}
          </Button>
        </div>
      )}
      {preview && <CleanupDialog selection={sel} onClose={() => setPreview(false)} onDone={() => setSel(EMPTY)} />}

      {q.isLoading ? (
        <Skeleton className="h-48" />
      ) : !s ? (
        <Alert>{t('loadError')}</Alert>
      ) : (
        <>
          <Card>
            <CardHeader icon={<TriangleAlert />} title={t('summary.matchedTitle')} description={t('summary.generatedAt', { at: d.dateTime(s.generatedAt) })} />
            <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 lg:grid-cols-5">
              {(['customers', 'buildings', 'elevators', 'users', 'materials', 'depots', 'faults', 'quotes', 'workOrders'] as const).map((k) => (
                <SummaryBox key={k} label={t(`group.${k}`)} value={s.summary.matched[k]} tone={s.summary.matched[k] ? 'warning' : 'neutral'} />
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader icon={<ShieldCheck />} title={t('summary.realTitle')} description={t('summary.realText')} />
            <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 lg:grid-cols-5">
              {(['customers', 'faults', 'maintenances', 'quotes', 'payments'] as const).map((k) => (
                <SummaryBox key={k} label={t(`real.${k}`)} value={s.summary.real[k]} tone="neutral" />
              ))}
            </div>
            <div className="px-4 pb-4">
              {Object.values(s.summary.real).every((n) => n === 0) ? (
                <Alert tone="success">{t('summary.noReal')}</Alert>
              ) : (
                <Alert tone="warning">{t('summary.hasReal')}</Alert>
              )}
            </div>
          </Card>

          <AccordionGroup mobileOnly>
            <div className="flex flex-col gap-6">
              <Group id="customers" icon={Users} title={t('group.customers')} total={s.summary.matched.customers} shown={s.customers.length} selectAll={pickAll('customerIds', s.customers.map((c) => c.id))}>
                {s.customers.map((c) => (
                  <Row key={c.id} href={`/customers/${c.id}`} title={c.code ? `${c.name} (${c.code})` : c.name} badges={archived(c.archived)} reasons={c.reasons} select={pick('customerIds', c.id, c.name)}>
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <CountsText counts={c.counts} />
                      <span aria-hidden>·</span>
                      <span>{t('balance')}</span>
                      <BalanceText value={c.balance} />
                    </span>
                  </Row>
                ))}
              </Group>

              <Group id="buildings" icon={Building2} title={t('group.buildings')} total={s.summary.matched.buildings} shown={s.buildings.length}>
                {s.buildings.map((b) => (
                  <Row key={b.id} href={`/buildings/${b.id}`} title={b.name} badges={archived(b.archived)} reasons={b.reasons}>
                    {t('customerOf', { name: b.customerName })} · <CountsText counts={b.counts} />
                  </Row>
                ))}
              </Group>

              <Group id="elevators" icon={Wrench} title={t('group.elevators')} total={s.summary.matched.elevators} shown={s.elevators.length}>
                {s.elevators.map((e) => (
                  <Row key={e.id} href={`/elevators/${e.id}`} title={`${e.code} · ${e.name}`} badges={archived(e.archived)} reasons={e.reasons}>
                    {e.buildingName} · <CountsText counts={e.counts} />
                  </Row>
                ))}
              </Group>

              <Group id="users" icon={Users} title={t('group.users')} total={s.summary.matched.users} shown={s.users.length}>
                {s.users.map((u) => (
                  <Row
                    key={u.id}
                    href={`/users/${u.id}`}
                    title={`${u.firstName} ${u.lastName}`}
                    badges={
                      <>
                        {u.self && <Badge tone="danger">{t('self')}</Badge>}
                        {u.status !== 'ACTIVE' && <Badge>{t(`userStatus.${u.status}`)}</Badge>}
                        {archived(u.archived)}
                      </>
                    }
                    reasons={u.reasons}
                  >
                    <span className="ltr-nums">{u.phone}</span>
                    {u.roles.length > 0 && <> · {u.roles.join(', ')}</>}
                  </Row>
                ))}
              </Group>

              <Group id="materials" icon={Package} title={t('group.materials')} total={s.summary.matched.materials} shown={s.materials.length}>
                {s.materials.map((m) => (
                  <Row key={m.id} href={`/stock/materials/${m.id}`} title={`${m.code} · ${m.name}`} badges={archived(m.archived)} reasons={m.reasons} />
                ))}
              </Group>

              <Group id="depots" icon={Warehouse} title={t('group.depots')} total={s.summary.matched.depots} shown={s.depots.length}>
                {s.depots.map((m) => (
                  <Row key={m.id} href={`/stock/depots/${m.id}`} title={m.name} badges={archived(m.archived)} reasons={m.reasons} />
                ))}
              </Group>

              <Group id="faults" icon={Siren} title={t('group.faults')} total={s.summary.matched.faults} shown={s.faults.length} selectAll={pickAll('faultIds', s.faults.map((x) => x.id))}>
                {s.faults.map((f) => (
                  <Row key={f.id} href={`/faults/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons} select={pick('faultIds', f.id, f.number)}>
                    {f.context}
                  </Row>
                ))}
              </Group>

              <Group id="quotes" icon={FileText} title={t('group.quotes')} total={s.summary.matched.quotes} shown={s.quotes.length} selectAll={pickAll('quoteIds', s.quotes.map((x) => x.id))}>
                {s.quotes.map((f) => (
                  <Row key={f.id} href={`/quotes/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons} select={pick('quoteIds', f.id, f.number)}>
                    {f.context}
                  </Row>
                ))}
              </Group>

              <Group id="workOrders" icon={ClipboardList} title={t('group.workOrders')} total={s.summary.matched.workOrders} shown={s.workOrders.length} selectAll={pickAll('workOrderIds', s.workOrders.map((x) => x.id))}>
                {s.workOrders.map((f) => (
                  <Row key={f.id} href={`/work-orders/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons} select={pick('workOrderIds', f.id, f.number)}>
                    {f.context}
                  </Row>
                ))}
              </Group>
            </div>
          </AccordionGroup>
        </>
      )}
    </div>
  );
}

/**
 * Toplu temizlik önizlemesi ve onayı (docs/01 B.5 "Toplu temizlik"): seçilen test kayıtlarına bağlı her halka sırayla
 * listelenir (stok geri girişi, borç ters kaydı, iptal, gizleme, cari arşivi). Onaylanınca tek işlemde yapılır.
 */
function CleanupDialog({ selection, onClose, onDone }: { selection: Sel; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('dataCleanup');
  const tc = useTranslations('common');
  const c = useChainText();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  // guvenlik-24: toplu temizlik şifre (+ açıksa iki adımlı kod) ister.
  const tr = useTranslations('backups.confirm');
  const totpEnabled = useMe().user.totpEnabled;
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [fieldErr, setFieldErr] = useState<{ password?: string; totp?: string }>({});
  const authOk = !!password && (!totpEnabled || /^\d{6}$/.test(totp));
  const body: CleanupSelection = selection;
  const pv = useQuery({ queryKey: ['system', 'data-cleanup', 'preview', body], queryFn: () => post<CleanupPreview>('/system/data-cleanup/preview', { selection: body }), retry: false, gcTime: 0 });
  const plan = pv.data;
  const run = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      setFieldErr({});
      // guvenlik-24: önce sunucudan yeni yedek istenir (şifre + kod burada doğrulanır); alınamazsa temizlik başlamaz.
      setBackingUp(true);
      const { requestId } = await post<{ requestId: string | null }>('/system/data-cleanup/backup', { password, ...(totpEnabled ? { totp } : {}) });
      while (requestId) {
        const s = await api<{ status: 'PENDING' | 'READY' | 'FAILED' }>(`/system/data-cleanup/backup/${requestId}`);
        if (s.status === 'READY') break;
        if (s.status === 'FAILED') {
          toast.error(t('bulk.backupFailed'));
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      setBackingUp(false);
      const r = await post<{ steps: number }>('/system/data-cleanup/run', { selection: body, planHash: plan.planHash, reason: reason.trim(), password, ...(totpEnabled ? { totp } : {}), ...(requestId ? { backupRequestId: requestId } : {}) });
      await qc.invalidateQueries();
      toast.success(t('bulk.doneToast', { n: r.steps }));
      onDone();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && (e.body.fields?.password || e.body.fields?.totp)) {
        setFieldErr({ password: e.body.fields.password, totp: e.body.fields.totp });
        return;
      }
      toast.error(errorText(e));
      void pv.refetch();
    } finally {
      setBusy(false);
      setBackingUp(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !busy && !o && onClose()}
      tone="danger"
      size="lg"
      icon={<Unlink />}
      title={t('bulk.dialogTitle')}
      description={t('bulk.dialogText')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={!plan?.canRun || !authOk} onClick={run} data-testid="cleanup-confirm">
            {t('bulk.confirm', { n: plan?.steps.length ?? 0 })}
          </Button>
        </>
      }
    >
      {pv.isLoading ? (
        <Skeleton className="h-40" />
      ) : pv.error ? (
        <Alert>{errorText(pv.error)}</Alert>
      ) : plan ? (
        <div className="flex flex-col gap-4" data-testid="cleanup-plan">
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(plan.summary.byType).map(([k, n]) => (
              <Badge key={k} tone="warning">
                {c.type(k as 'quote')}: {n}
              </Badge>
            ))}
          </div>
          {plan.steps.length === 0 ? <Alert tone="success">{t('bulk.nothing')}</Alert> : <ChainPlanList plan={plan} compact />}
          {plan.canRun && (
            <Field label={c.t('reason')} hint={c.t('reasonHint')}>
              {(fid, d) => <Textarea id={fid} aria-describedby={d} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
          )}
          {plan.canRun && (
            <Field label={tr('password')} error={fieldErr.password}>
              {(fid, d) => (
                <PasswordInput id={fid} aria-describedby={d} aria-invalid={!!fieldErr.password} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="cleanup-password" />
              )}
            </Field>
          )}
          {backingUp && <Alert tone="brand">{t('bulk.backingUp')}</Alert>}
          {plan.canRun && totpEnabled && (
            <Field label={tr('totp')} error={fieldErr.totp}>
              {(fid, d) => (
                <Input
                  id={fid}
                  aria-describedby={d}
                  aria-invalid={!!fieldErr.totp}
                  value={totp}
                  onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  className="text-center tracking-[0.4em]"
                />
              )}
            </Field>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
