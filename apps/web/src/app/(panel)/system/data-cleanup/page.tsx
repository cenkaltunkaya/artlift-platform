'use client';
import { useQuery } from '@tanstack/react-query';
import type { CleanupReason, DataCleanupScan, TestWord } from '@artlift/shared';
import { Building2, ClipboardList, Eraser, FileText, Package, ShieldCheck, Siren, TriangleAlert, Users, Warehouse, Wrench, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { BalanceText } from '@/components/account/parts';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';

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

function Row({ href, title, badges, reasons, children }: { href: string; title: ReactNode; badges?: ReactNode; reasons: CleanupReason[]; children?: ReactNode }) {
  const reason = useReasonText();
  return (
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link href={href} className="min-w-0 text-[15px] font-semibold break-words text-brand-strong hover:underline">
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
      {children && <div className="mt-1.5 text-[13px] text-muted">{children}</div>}
    </li>
  );
}

function Group({ id, icon: Icon, title, total, shown, children }: { id: string; icon: LucideIcon; title: string; total: number; shown: number; children: ReactNode }) {
  const t = useTranslations('dataCleanup');
  return (
    <AccordionItem id={id}>
      <Card>
        <CardHeader icon={<Icon />} title={title} summary={t('groupCount', { n: total })} description={t('groupCount', { n: total })} />
        {total === 0 ? (
          <p className="px-5 py-4 text-sm text-muted">{t('groupEmpty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-line" aria-label={title}>
              {children}
            </ul>
            {shown < total && <p className="px-5 py-3 text-[13px] text-muted">{t('truncated', { shown, total })}</p>}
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
      <span className="text-[13px] text-muted">{label}</span>
    </div>
  );
}

export default function DataCleanupPage() {
  const t = useTranslations('dataCleanup');
  const d = useDate();
  const q = useQuery({ queryKey: ['system', 'data-cleanup'], queryFn: () => api<DataCleanupScan>('/system/data-cleanup/scan'), staleTime: 30_000 });
  const s = q.data;
  const archived = (a: boolean) => (a ? <Badge>{t('archived')}</Badge> : null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<Eraser />} title={t('title')} description={t('description')} />
      <Alert tone="brand">{t('notice')}</Alert>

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
              <Group id="customers" icon={Users} title={t('group.customers')} total={s.summary.matched.customers} shown={s.customers.length}>
                {s.customers.map((c) => (
                  <Row key={c.id} href={`/customers/${c.id}`} title={c.code ? `${c.name} (${c.code})` : c.name} badges={archived(c.archived)} reasons={c.reasons}>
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

              <Group id="faults" icon={Siren} title={t('group.faults')} total={s.summary.matched.faults} shown={s.faults.length}>
                {s.faults.map((f) => (
                  <Row key={f.id} href={`/faults/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons}>
                    {f.context}
                  </Row>
                ))}
              </Group>

              <Group id="quotes" icon={FileText} title={t('group.quotes')} total={s.summary.matched.quotes} shown={s.quotes.length}>
                {s.quotes.map((f) => (
                  <Row key={f.id} href={`/quotes/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons}>
                    {f.context}
                  </Row>
                ))}
              </Group>

              <Group id="workOrders" icon={ClipboardList} title={t('group.workOrders')} total={s.summary.matched.workOrders} shown={s.workOrders.length}>
                {s.workOrders.map((f) => (
                  <Row key={f.id} href={`/work-orders/${f.id}`} title={`${f.number} · ${f.text}`} reasons={f.reasons}>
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
