'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  DIAGNOSTIC_FIX_WITH_IDS,
  DIAGNOSTIC_SECTIONS,
  type DiagnosticFixKey,
  type DiagnosticFixPreview,
  type DiagnosticFixResult,
  type DiagnosticItem,
  type DiagnosticResult,
  type DiagnosticScan,
  type DiagnosticSection,
  type DiagnosticStatus,
} from '@artlift/shared';
import {
  ArrowUpRight,
  Bell,
  CircleAlert,
  CircleCheck,
  ChevronDown,
  CircleHelp,
  Coins,
  Package,
  Server,
  Siren,
  Stethoscope,
  TriangleAlert,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/cn';

/**
 * Sorunları tara (21.12.2026 Cenk; gereksinimler "Sorunları tara", mimari 15.10). Yalnız `system.diagnose` (yetkili).
 * Tarama yalnız bakar; "Düzelt" önce önizleme gösterir, onaydan sonra yalnız güvenli işlemi yapar.
 */
const SECTION_ICON: Record<DiagnosticSection, LucideIcon> = {
  server: Server,
  faults: Siren,
  maintenance: Wrench,
  stock: Package,
  finance: Coins,
  notifications: Bell,
  users: Users,
};
const ORDER: Record<DiagnosticStatus, number> = { ERROR: 0, WARN: 1, SKIPPED: 2, OK: 3 };
const TONE = { ERROR: 'danger', WARN: 'warning', OK: 'success', SKIPPED: 'neutral' } as const;
const STATUS_ICON: Record<DiagnosticStatus, LucideIcon> = { ERROR: CircleAlert, WARN: TriangleAlert, OK: CircleCheck, SKIPPED: CircleHelp };
const DATE_PARAMS = new Set(['at', 'endDate']);

/** Sunucudan gelen değişkenler: tarih olanlar yerel biçime çevrilir. */
function useParams() {
  const d = useDate();
  return (p: Record<string, string | number> | null | undefined, extra: Record<string, string | number> = {}) => {
    const out: Record<string, string | number> = { ...extra };
    for (const [k, v] of Object.entries(p ?? {})) out[k] = DATE_PARAMS.has(k) && typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? (v.length === 10 ? d.date(v) : d.dateTime(v)) : v;
    return out;
  };
}

function StatusIcon({ status, className }: { status: DiagnosticStatus; className?: string }) {
  const Icon = STATUS_ICON[status];
  const color = { ERROR: 'text-danger', WARN: 'text-warning', OK: 'text-success', SKIPPED: 'text-muted' }[status];
  return <Icon aria-hidden className={cn('size-5 shrink-0', color, className)} />;
}

function ItemRow({ check, it }: { check: string; it: DiagnosticItem }) {
  const t = useTranslations('diagnostics');
  const params = useParams();
  let title = it.title;
  let sub = it.sub;
  if (check === 'server.jobs') {
    title = t(`jobs.${it.id}` as 'jobs.messages');
    sub = it.sub ? t(`jobHealth.${it.sub}` as 'jobHealth.LATE', params(it.params, { minutes: 0 })) : null;
  } else if (check === 'server.migrations' && it.sub) sub = t(`migration.${it.sub}` as 'migration.PENDING');
  const key = `checks.${check}.item`;
  const line = it.params && check !== 'server.jobs' && t.has(key as 'title') ? t(key as 'title', params(it.params)) : null;
  const body = (
    <>
      <span className={cn('min-w-0 font-medium break-words', it.href && 'text-brand-strong group-hover:underline')}>{title}</span>
      {(sub || line) && <span className="text-[0.8125rem] text-muted">{[sub, line].filter(Boolean).join(' · ')}</span>}
    </>
  );
  return (
    <li>
      {it.href ? (
        <Link href={it.href} className="group flex flex-col gap-0.5 rounded-md px-3 py-2 hover:bg-canvas">
          {body}
        </Link>
      ) : (
        <div className="flex flex-col gap-0.5 px-3 py-2">{body}</div>
      )}
    </li>
  );
}

function CheckRow({ r, onFix }: { r: DiagnosticResult; onFix: (k: DiagnosticFixKey) => void }) {
  const t = useTranslations('diagnostics');
  const params = useParams();
  const base = `checks.${r.key}`;
  const p = params(r.params, { count: r.count });
  const text = r.status === 'SKIPPED' ? t(`skipped.${String(r.params.reason ?? 'FAILED')}` as 'skipped.FAILED') : t(`${base}.${r.status}` as 'title', p);
  const problem = r.status === 'ERROR' || r.status === 'WARN';
  return (
    <li className="px-5 py-4" data-check={r.key} data-status={r.status}>
      <div className="flex items-start gap-3">
        <StatusIcon status={r.status} className="mt-0.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-base font-semibold">{t(`${base}.title` as 'title')}</h3>
            <Badge tone={TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
          </div>
          <p className={cn('text-sm', problem ? 'text-ink' : 'text-muted')}>{text}</p>
          {problem && (
            <>
              <div className="rounded-lg bg-canvas px-3 py-2 text-sm ring-1 ring-line ring-inset">
                <span className="font-medium">{t('whatToDo')} </span>
                {t(`${base}.action` as 'title')}
              </div>
              {r.items.length > 0 && (
                <div>
                  <p className="mb-1 text-[0.8125rem] font-medium text-muted">{t('affected')}</p>
                  <ul className="-mx-3 flex flex-col">
                    {r.items.map((it) => (
                      <ItemRow key={it.id} check={r.key} it={it} />
                    ))}
                  </ul>
                  {r.count > r.items.length && <p className="text-[0.8125rem] text-muted">{t('more', { n: r.count - r.items.length })}</p>}
                </div>
              )}
              {(r.fixable || r.link) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {r.fixable && (
                    <Button size="sm" onClick={() => onFix(r.key as DiagnosticFixKey)}>
                      <Wrench className="size-4" aria-hidden />
                      {t('fix')}
                    </Button>
                  )}
                  {r.link && (
                    <Link href={r.link} className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-3 text-[0.8125rem] font-medium hover:bg-canvas">
                      {t('openPage')}
                      <ArrowUpRight className="size-4" aria-hidden />
                    </Link>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function SectionCard({ section, results, onFix }: { section: DiagnosticSection; results: DiagnosticResult[]; onFix: (k: DiagnosticFixKey) => void }) {
  const t = useTranslations('diagnostics');
  const Icon = SECTION_ICON[section];
  const sorted = [...results].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const problems = sorted.filter((r) => r.status === 'ERROR' || r.status === 'WARN');
  const quiet = sorted.filter((r) => r.status === 'OK' || r.status === 'SKIPPED');
  const n = (s: DiagnosticStatus) => results.filter((r) => r.status === s).length;
  return (
    <Card data-section={section}>
      <CardHeader
        icon={<Icon />}
        title={t(`sections.${section}`)}
        actions={
          <div className="flex flex-wrap gap-1.5">
            {(['ERROR', 'WARN'] as const).map((s) => n(s) > 0 && <Badge key={s} tone={TONE[s]}>{`${n(s)} ${t(`summary.${s}`)}`}</Badge>)}
            {n('ERROR') + n('WARN') === 0 && <Badge tone="success">{t('summary.OK')}</Badge>}
          </div>
        }
      />
      {problems.length > 0 && (
        <ul className="divide-y divide-line">
          {problems.map((r) => (
            <CheckRow key={r.key} r={r} onFix={onFix} />
          ))}
        </ul>
      )}
      {/* Sorunsuz ve ölçülemeyen kontroller kapalı bir listede: telefonda sayfa kısa kalsın, sorunlar öne çıksın. */}
      {quiet.length > 0 && (
        <details className={cn('group', problems.length > 0 && 'border-t border-line')} open={problems.length === 0 && quiet.length <= 3}>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
            <CircleCheck aria-hidden className="size-4 text-success" />
            {t('okChecks', { n: quiet.length })}
            <ChevronDown aria-hidden className="ms-auto size-4 transition-transform group-open:rotate-180" />
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {quiet.map((r) => (
              <CheckRow key={r.key} r={r} onFix={onFix} />
            ))}
          </ul>
        </details>
      )}
      {section === 'server' && <p className="border-t border-line px-5 py-3 text-[0.8125rem] text-muted">{t('serverMore')}</p>}
    </Card>
  );
}

function FixDialog({ check, onClose, onDone }: { check: DiagnosticFixKey; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('diagnostics');
  const errorText = useErrorText();
  const [preview, setPreview] = useState<DiagnosticFixPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const withIds = DIAGNOSTIC_FIX_WITH_IDS.includes(check);
  useEffect(() => {
    let live = true;
    post<DiagnosticFixPreview>('/system/diagnostics/fix/preview', { check })
      .then((p) => live && setPreview(p))
      .catch((e) => {
        if (!live) return;
        toast.error(errorText(e));
        onClose();
      });
    return () => {
      live = false;
    };
    // Pencere her açılışta bir kez önizleme ister.
  }, [check]);
  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await post<DiagnosticFixResult>('/system/diagnostics/fix', { check, ids: withIds ? preview.items.map((i) => i.id) : [] });
      toast.success(r.done > 0 ? t('fixDone', { n: r.done }) : t('fixNothing'));
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const nothing = !!preview && preview.count === 0 && preview.items.length === 0;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      size="md"
      icon={<Wrench />}
      title={t('fixTitle')}
      description={t(`checks.${check}.title` as 'title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('fixCancel')}
          </Button>
          <Button onClick={confirm} loading={busy} disabled={!preview || nothing}>
            {t('fixConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>{t(`fixes.${check}` as 'fixTitle')}</p>
        {!preview ? (
          <Skeleton className="h-24" />
        ) : nothing ? (
          <Alert tone="success">{t('fixNothing')}</Alert>
        ) : (
          <>
            <p className="font-medium">{t('fixCount', { n: preview.count || preview.items.length })}</p>
            {preview.items.length > 0 && (
              <ul className="-mx-3 flex max-h-72 flex-col overflow-y-auto">
                {preview.items.map((it) => (
                  <ItemRow key={it.id} check={check} it={{ ...it, href: null }} />
                ))}
              </ul>
            )}
          </>
        )}
        <p className="text-[0.8125rem] text-muted">{t('fixAudit')}</p>
      </div>
    </Dialog>
  );
}

function SummaryBox({ status, value }: { status: DiagnosticStatus; value: number }) {
  const t = useTranslations('diagnostics');
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-canvas px-3 py-2.5 ring-1 ring-line ring-inset" data-summary={status}>
      <StatusIcon status={status} />
      <div className="flex flex-col">
        <span className="text-xl leading-tight font-semibold tabular-nums">{value}</span>
        <span className="text-[0.8125rem] text-muted">{t(`summary.${status}`)}</span>
      </div>
    </div>
  );
}

export default function DiagnosticsPage() {
  const t = useTranslations('diagnostics');
  const can = useCan();
  const d = useDate();
  const errorText = useErrorText();
  const sections = DIAGNOSTIC_SECTIONS.filter((s) => s !== 'server' || can('system.backup'));
  const [chosen, setChosen] = useState<DiagnosticSection[]>([]);
  const [scan, setScan] = useState<DiagnosticScan | null>(null);
  const [busy, setBusy] = useState(false);
  const [fix, setFix] = useState<DiagnosticFixKey | null>(null);

  const run = async (only?: DiagnosticSection[]) => {
    setBusy(true);
    try {
      const s = await post<DiagnosticScan>('/system/diagnostics/scan', only?.length ? { sections: only } : {});
      setScan(s);
    } catch (e) {
      toast.error(e instanceof ApiError && e.code === 'DIAGNOSTICS_BUSY' ? t('busy') : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (s: DiagnosticSection) => setChosen((c) => (c.includes(s) ? c.filter((x) => x !== s) : [...c, s]));
  const problems = scan ? scan.summary.error + scan.summary.warn : 0;

  return (
    <div className="flex flex-col gap-6 pb-20">
      <PageHeader icon={<Stethoscope />} title={t('title')} description={t('description')} />
      <Alert tone="brand">{t('intro')}</Alert>

      <Card>
        <CardHeader icon={<Stethoscope />} title={t('chooseSections')} description={t('chooseHint')} />
        <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('chooseSections')}>
            {sections.map((s) => {
              const Icon = SECTION_ICON[s];
              const on = chosen.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(s)}
                  className={cn(
                    'inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-ink hover:bg-canvas',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {t(`sections.${s}`)}
                </button>
              );
            })}
          </div>
          {!can('system.backup') && <p className="text-[0.8125rem] text-muted">{t('serverOnly')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => run(chosen)} loading={busy} className="max-sm:w-full">
              <Stethoscope className="size-4" aria-hidden />
              {busy ? t('scanning') : chosen.length ? t('scanSelected', { n: chosen.length }) : scan ? t('rescan') : t('scanAll')}
            </Button>
          </div>
        </div>
      </Card>

      {busy && !scan && <Skeleton className="h-64" />}
      {!busy && !scan && <p className="text-sm text-muted">{t('empty')}</p>}

      {scan && (
        <>
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['ERROR', 'WARN', 'OK', 'SKIPPED'] as const).map((s) => (
                <SummaryBox key={s} status={s} value={scan.summary[s.toLowerCase() as 'ok']} />
              ))}
            </div>
            <p className="text-[0.8125rem] text-muted">{t('lastScan', { at: d.dateTime(scan.finishedAt), seconds: Math.max(1, Math.round(scan.durationMs / 1000)) })}</p>
            {problems === 0 && <Alert tone="success">{t('allGood')}</Alert>}
          </div>
          {scan.sections.map((s) => (
            <SectionCard key={s} section={s} results={scan.results.filter((r) => r.section === s)} onFix={setFix} />
          ))}
        </>
      )}

      {fix && (
        <FixDialog
          check={fix}
          onClose={() => setFix(null)}
          onDone={() => {
            setFix(null);
            void run(scan?.sections.length === sections.length ? undefined : scan?.sections);
          }}
        />
      )}
    </div>
  );
}
