'use client';
import { REPORT_PERIODS, type ReportExportKey, type ReportPeriod } from '@artlift/shared';
import { ArrowDownRight, ArrowUpRight, FileSpreadsheet, Lock, Minus, ShieldAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert, EmptyState } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { exportXlsx, type Compared } from '@/lib/reports';
import { useCan, useIsCustomer } from '@/lib/session';

/** Yetkisi olmayan rapor sayfası: açık uyarı (asıl kontrol sunucuda; yanıt zaten 403). */
export function NoAccess() {
  const t = useTranslations();
  // Müşteri tarafı kişiye "rol / yetki" denmez (ekran-portal-17).
  const customer = useIsCustomer();
  return (
    <EmptyState
      icon={<Lock />}
      title={customer ? t('common.noAccessCustomerTitle') : t('common.noAccessTitle')}
      description={customer ? t('common.noAccessCustomerText') : t('common.noAccessText')}
      action={<LinkButton href={customer ? '/portal' : '/'}>{customer ? t('nav.tab.home') : t('nav.dashboard')}</LinkButton>}
    />
  );
}

/** Dönem seçici: Bu ay / Geçen ay / Bu çeyrek / Bu yıl / Son 12 ay / Tarih aralığı. */
export function PeriodPicker({
  period,
  from,
  to,
  onChange,
  fallback,
  periods = REPORT_PERIODS,
}: {
  period: ReportPeriod;
  from: string;
  to: string;
  onChange: (patch: Record<string, string | null>) => void;
  /** Tarih aralığına geçilince kutulara konacak günler (o anki dönem) */
  fallback?: { from: string; to: string };
  periods?: readonly ReportPeriod[];
}) {
  const t = useTranslations('reportPages.period');
  const custom = period === 'custom';
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div role="radiogroup" aria-label={t('label')} className="flex max-w-full flex-wrap gap-1 rounded-lg bg-canvas p-1">
        {periods.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={period === k}
            onClick={() =>
              onChange(
                k === 'custom'
                  ? { period: k, from: from || fallback?.from || null, to: to || fallback?.to || null }
                  : { period: k, from: null, to: null },
              )
            }
            className={cn(
              'h-10 rounded-md px-3 text-sm font-medium whitespace-nowrap',
              period === k ? 'bg-surface shadow-sm' : 'text-muted hover:text-ink',
            )}
          >
            {t(k)}
          </button>
        ))}
      </div>
      {custom && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('from')}>
            {(id) => (
              <Input id={id} type="date" value={from} onChange={(e) => onChange({ from: e.target.value })} className="w-40!" />
            )}
          </Field>
          <Field label={t('to')}>
            {(id) => (
              <Input id={id} type="date" value={to} onChange={(e) => onChange({ to: e.target.value })} className="w-40!" />
            )}
          </Field>
          {from && to && from > to && <p className="text-[13px] text-danger">{t('badRange')}</p>}
        </div>
      )}
    </div>
  );
}

/** Karşılaştırma satırı: yukarı/aşağı ok ve yüzde; veri yoksa "—". `inverse`: düşüş iyidir (ör. arıza sayısı). */
export function Delta({ change, label, inverse }: { change: number | null; label: string; inverse?: boolean }) {
  const t = useTranslations('reportPages.compare');
  const f = useFormatter();
  if (change === null)
    return (
      <span className="flex items-center gap-1 text-[12px] text-muted">
        <span className="w-3.5 shrink-0 text-center">{t('none')}</span>
        <span>{label}</span>
      </span>
    );
  const up = change > 0;
  const flat = change === 0;
  const good = flat ? null : inverse ? !up : up;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'flex items-center gap-1 text-[12px] font-medium',
        good === null ? 'text-muted' : good ? 'text-success' : 'text-danger',
      )}
    >
      <Icon className="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />
      <span>
        {t(up ? 'up' : flat ? 'flat' : 'down', { pct: f.number(Math.abs(change), { maximumFractionDigits: 1, numberingSystem: 'latn' }) })}{' '}
        <span className="font-normal text-muted">{label}</span>
      </span>
    </span>
  );
}

/** Kutucuğun altındaki iki karşılaştırma (geçen dönem ve geçen yılın aynı dönemi). */
export function Comparisons({ c, monthly, inverse }: { c: Pick<Compared, 'changePrevious' | 'changePreviousYear'>; monthly: boolean; inverse?: boolean }) {
  const t = useTranslations('reportPages.compare');
  return (
    <span className="mt-3 flex flex-col gap-0.5 border-t border-line pt-2" data-testid="comparisons">
      <Delta change={c.changePrevious} label={t(monthly ? 'vsLastMonth' : 'vsPrevious')} inverse={inverse} />
      <Delta change={c.changePreviousYear} label={t(monthly ? 'vsLastYearMonth' : 'vsLastYear')} inverse={inverse} />
    </span>
  );
}

/** Yatay çubuk (yüzde veya oran); sade CSS, grafik kütüphanesi yok. */
export function Bar({ value, max, tone = 'brand', label }: { value: number; max: number; tone?: 'brand' | 'success' | 'warning' | 'danger'; label?: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const color = { brand: 'bg-brand', success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' }[tone];
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-canvas ring-1 ring-line ring-inset" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className={cn('block h-full rounded-full', color)} style={{ width: `${w}%` }} />
    </span>
  );
}

/** Ay ay dikey çubuklar (son 12 ay gibi). Değeri olmayan ay soluk ve kısa görünür. */
export function MonthBars({
  items,
  label,
  format,
  max,
}: {
  items: { key: string; short: string; value: number | null; title: string }[];
  label: string;
  format: (v: number | null) => string;
  max?: number;
}) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value ?? 0));
  return (
    <figure aria-label={label} className="min-w-0">
      <div className="flex h-28 items-end gap-1 sm:gap-1.5">
        {items.map((i) => (
          <div key={i.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={i.title}>
            <span className="text-[10px] text-muted tabular-nums max-sm:hidden">{i.value === null ? '' : format(i.value)}</span>
            <span
              className={cn('block w-full rounded-t-sm', i.value === null ? 'bg-line' : 'bg-brand')}
              style={{ height: `${i.value === null ? 3 : Math.max(3, (i.value / top) * 80)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 sm:gap-1.5" aria-hidden>
        {items.map((i) => (
          <span key={i.key} className="min-w-0 flex-1 truncate text-center text-[10px] text-muted">
            {i.short}
          </span>
        ))}
      </div>
      {/* Ekran okuyucu için aynı veri liste olarak */}
      <ul className="sr-only">
        {items.map((i) => (
          <li key={i.key}>
            {i.title}: {format(i.value)}
          </li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * Ortak "Excel'e aktar" düğmesi. Ekrandaki süzgeçler aynen gider; KVKK uyarısı gösterilir. Büyük listede dosya arka
 * planda hazırlanır ("hazır olunca bildirim"), "Hazırlanan dosyalarım" sayfasından indirilir. Yetkisi olmayana görünmez.
 */
export function ExportButton({
  reportKey,
  query,
  disabled,
  size = 'md',
  label,
}: {
  /** Düğme yazısı (varsayılan "Excel"); ör. kritik stokta "Sipariş listesi". */
  label?: string;
  reportKey: ReportExportKey;
  query: URLSearchParams | string | (() => URLSearchParams | string);
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const t = useTranslations('reportPages.export');
  const can = useCan();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  if (!can('report.export')) return null;
  const run = async () => {
    setBusy(true);
    try {
      const r = await exportXlsx(reportKey, typeof query === 'function' ? query() : query);
      if (r.queued) setQueued(true);
      else {
        toast.success(t('done', { count: r.rows }));
        setOpen(false);
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        variant="secondary"
        size={size}
        disabled={disabled}
        onClick={() => {
          setQueued(false);
          setOpen(true);
        }}
      >
        <FileSpreadsheet className="size-4" aria-hidden />
        {label ?? t('button')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        icon={<FileSpreadsheet />}
        title={t('title')}
        description={t('description')}
        footer={
          queued ? (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('close')}
              </Button>
              <LinkButton href="/reports/exports">{t('myFiles')}</LinkButton>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('cancel')}
              </Button>
              <Button loading={busy} onClick={run}>
                <FileSpreadsheet className="size-4" aria-hidden />
                {t('download')}
              </Button>
            </>
          )
        }
      >
        {queued ? (
          <Alert tone="success">{t('queued')}</Alert>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning-soft px-3 py-2.5 text-warning">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{t('kvkk')}</span>
            </p>
            <p className="text-muted">{t('logged')}</p>
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Rapor sayfalarının üstündeki "Raporlar" geri bağlantısı. */
export function ReportsBack() {
  const t = useTranslations('reportPages');
  return <BackLink href="/reports">{t('back')}</BackLink>;
}

/** Mobilde kart, geniş ekranda tablo: aynı satırlar iki biçimde. */
export function ResponsiveList({ cards, table, label }: { cards: ReactNode; table: ReactNode; label: string }) {
  return (
    <>
      <ul className="divide-y divide-line md:hidden" aria-label={label}>
        {cards}
      </ul>
      <div className="hidden overflow-x-auto md:block">{table}</div>
    </>
  );
}

export const th = 'px-3 py-2.5 text-start font-medium whitespace-nowrap text-muted';
export const thEnd = 'px-3 py-2.5 text-end font-medium whitespace-nowrap text-muted';
export const td = 'px-3 py-2.5';
export const tdEnd = 'px-3 py-2.5 text-end tabular-nums whitespace-nowrap';

/** Kısa özet şeridi: telefonda 2×2, geniş ekranda tek satır. Büyük para tutarları kutuya sığar. */
export function SummaryStrip({ items }: { items: { label: string; value: ReactNode; tone?: 'danger' | 'success' | 'warning' }[] }) {
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-surface lg:grid-cols-4">
      {items.map((it, i) => (
        <div key={i} className="flex min-w-0 flex-col gap-0.5 border-line px-4 py-3 max-lg:nth-[n+3]:border-t max-lg:even:border-s lg:not-first:border-s">
          <dt className="text-[13px] text-muted">{it.label}</dt>
          <dd
            className={cn(
              'text-lg leading-tight font-semibold tabular-nums break-words sm:text-xl',
              it.tone === 'danger' && 'text-danger',
              it.tone === 'success' && 'text-success',
              it.tone === 'warning' && 'text-warning',
            )}
          >
            {it.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
