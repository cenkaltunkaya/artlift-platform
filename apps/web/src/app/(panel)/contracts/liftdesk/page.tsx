'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Eye, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay, useQuoteFormat, type LiftdeskPreview, type LiftdeskReport, type LiftdeskRow } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/**
 * Liftdesk aktarımındaki tarih ve ücretlerden sözleşme üretimi; tekrar çalıştırmak mükerrer açmaz. Hata avı H3
 * (19.12.2026): önce ön izleme (kaç sözleşme, hangi cariler, tutarlar), sonra onay; yalnız veri aktarımı izniyle.
 */
export default function LiftdeskContractsPage() {
  const t = useTranslations('contracts.liftdesk');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const day = useDay();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const f = useQuoteFormat();
  const allowed = can('contract.manage') && can('contract.import');
  const [report, setReport] = useState<LiftdeskReport | null>(null);
  const [preview, setPreview] = useState<LiftdeskPreview | null>(null);

  const loadPreview = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      setPreview(await api<LiftdeskPreview>('/contracts/generate-liftdesk/preview'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setReport(await post<LiftdeskReport>('/contracts/generate-liftdesk', { token: preview.token }));
      setPreview(null);
      void qc.invalidateQueries({ queryKey: ['contracts'] });
    } catch (e) {
      setError(errorText(e));
      // Veri değiştiyse yeni ön izleme gösterilir; kullanıcı yeniden onaylar.
      try {
        setPreview(await api<LiftdeskPreview>('/contracts/generate-liftdesk/preview'));
      } catch {
        setPreview(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const list = (title: string, rows: LiftdeskRow[], hint?: string) =>
    rows.length > 0 && (
      <Card>
        <CardHeader title={`${title} (${rows.length})`} description={hint} />
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.elevatorId}>
              <Link href={`/elevators/${r.elevatorId}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {r.name} <span className="font-mono text-xs text-muted">{r.code}</span>
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {r.customer} · {r.building}
                    {r.contractNumber ? ` · ${r.contractNumber}` : ''}
                    {r.reason ? ` · ${t.has(`reason.${r.reason}`) ? t(`reason.${r.reason}`) : r.reason}` : ''}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/contracts">{t('back')}</BackLink>
        <PageHeader icon={<Upload />} title={t('title')} description={t('description')} />
      </div>
      <Card className="p-5">
        <ul className="mb-4 list-disc ps-5 text-sm text-muted">
          <li>{t('rule1')}</li>
          <li>{t('rule2')}</li>
          <li>{t('rule3')}</li>
        </ul>
        {!allowed && <Alert tone="warning">{t('noPermission')}</Alert>}
        {!preview && (
          <Button className="h-12" loading={busy} disabled={!allowed} onClick={loadPreview}>
            <Eye className="size-4" aria-hidden />
            {report ? t('previewAgain') : t('preview')}
          </Button>
        )}
      </Card>
      {error && <Alert>{error}</Alert>}
      {preview && (
        <>
          <Card className="p-5">
            <p className="font-medium">
              {preview.contractCount
                ? t('previewSummary', { contracts: preview.contractCount, customers: preview.customerCount, elevators: preview.elevatorCount, total: f.money(preview.monthlyTotal) })
                : t('previewNothing')}
            </p>
            {preview.missingPriceCount > 0 && <p className="mt-1 text-sm text-warning">{t('previewMissingPrice', { count: preview.missingPriceCount })}</p>}
            <p className="mt-1 text-sm text-muted">{t('previewSkipped', { already: preview.alreadyGenerated, active: preview.hasActiveContract.length, missing: preview.missingData.length })}</p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Button className="h-12" loading={busy} disabled={!preview.contractCount} onClick={run}>
                <Upload className="size-4" aria-hidden />
                {t('confirm', { count: preview.contractCount })}
              </Button>
              <Button variant="secondary" className="h-12" disabled={busy} onClick={() => setPreview(null)}>
                {t('previewCancel')}
              </Button>
            </div>
          </Card>
          {preview.contracts.length > 0 && (
            <Card>
              <CardHeader title={`${t('willCreate')} (${preview.contracts.length})`} />
              <ul className="divide-y divide-line">
                {preview.contracts.map((c) => (
                  <li key={`${c.customerId}-${c.startDate}-${c.endDate}`} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.customer}</span>
                      <span className="block text-xs text-muted">
                        {day(c.startDate)} – {day(c.endDate)} · {t('elevatorCount', { count: c.elevatorCount })}
                        {c.missingPriceCount > 0 ? ` · ${t('missingPriceShort', { count: c.missingPriceCount })}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{t('monthly', { total: f.money(c.monthlyTotal) })}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {list(t('missingData'), preview.missingData, t('missingDataHint'))}
          {list(t('hasActive'), preview.hasActiveContract, t('hasActiveHint'))}
        </>
      )}
      {report && (
        <>
          <Alert tone={report.created ? 'success' : 'brand'}>
            {t('summary', { created: report.created, elevators: report.elevatorCount, already: report.alreadyGenerated })}
          </Alert>
          {report.contracts.length > 0 && (
            <Card>
              <CardHeader title={`${t('created')} (${report.contracts.length})`} />
              <ul className="divide-y divide-line">
                {report.contracts.map((c) => (
                  <li key={c.id}>
                    <Link href={`/contracts/${c.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{c.customer}</span>
                        <span className="block text-xs text-muted">
                          <span className="font-mono">{c.number}</span> · {day(c.startDate)} – {day(c.endDate)} · {t('elevatorCount', { count: c.elevatorCount })}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {list(t('missingPrice'), report.missingPrice, t('missingPriceHint'))}
          {list(t('missingData'), report.missingData, t('missingDataHint'))}
          {list(t('hasActive'), report.hasActiveContract, t('hasActiveHint'))}
        </>
      )}
    </div>
  );
}
