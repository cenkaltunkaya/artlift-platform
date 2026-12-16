'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDay, type LiftdeskReport, type LiftdeskRow } from '@/lib/quotes';
import { useCan } from '@/lib/session';

/** Liftdesk aktarımındaki tarih ve ücretlerden sözleşme üretimi; tekrar çalıştırmak mükerrer açmaz. */
export default function LiftdeskContractsPage() {
  const t = useTranslations('contracts.liftdesk');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const day = useDay();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<LiftdeskReport | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await post<LiftdeskReport>('/contracts/generate-liftdesk'));
      void qc.invalidateQueries({ queryKey: ['contracts'] });
    } catch (e) {
      setError(errorText(e));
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
              <Link
                href={`/elevators/${r.elevatorId}`}
                className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60"
              >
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
        <Button className="h-12" loading={busy} disabled={!can('contract.manage')} onClick={run}>
          <Upload className="size-4" aria-hidden />
          {report ? t('runAgain') : t('run')}
        </Button>
      </Card>
      {error && <Alert>{error}</Alert>}
      {report && (
        <>
          <Alert tone={report.created ? 'success' : 'brand'}>
            {t('summary', {
              created: report.created,
              elevators: report.elevatorCount,
              already: report.alreadyGenerated,
            })}
          </Alert>
          {report.contracts.length > 0 && (
            <Card>
              <CardHeader title={`${t('created')} (${report.contracts.length})`} />
              <ul className="divide-y divide-line">
                {report.contracts.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/contracts/${c.id}`}
                      className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-canvas/60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{c.customer}</span>
                        <span className="block text-xs text-muted">
                          <span className="font-mono">{c.number}</span> · {day(c.startDate)} –{' '}
                          {day(c.endDate)} · {t('elevatorCount', { count: c.elevatorCount })}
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
