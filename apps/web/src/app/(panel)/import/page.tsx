'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { TechnicianMatchCard } from '@/components/registry/technician-match-card';
import { Button, buttonClass, LinkButton } from '@/components/ui/button';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

type Counts = { customers: number; buildings: number; elevators: number };
type Warning = { code: string; file: 'customers' | 'elevators'; row: number; params: Record<string, string> };
type Preview = {
  counts: Counts & { skippedRows: number };
  newCounts: Counts;
  warnings: Warning[];
  sample: { name: string; code: string | null; buildings: { name: string; region: string | null; elevators: number }[] }[];
};

const SHOW = 200;

function formOf(files: File[]) {
  const f = new FormData();
  for (const file of files) f.append('files', file);
  return f;
}

export default function ImportPage() {
  const t = useTranslations('importer');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Counts | null>(null);
  const [showAll, setShowAll] = useState(false);

  const reset = () => {
    setFiles([]);
    setPreview(null);
    setDone(null);
    setShowAll(false);
    if (input.current) input.current.value = '';
  };

  const runPreview = async () => {
    setBusy(true);
    try {
      setPreview(await api<Preview>('/import/registry/preview', { method: 'POST', form: formOf(files) }));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    const res = await api<{ created: Counts }>('/import/registry/commit', { method: 'POST', form: formOf(files) });
    setDone(res.created);
    setPreview(null);
    void qc.invalidateQueries();
  };

  // Uyarı metnindeki alan adını okunur hâle getir (ör. labelDate → etiket tarihi).
  const fieldLabel = (f?: string) => (f ? (t.has(`field.${f}`) ? t(`field.${f}`) : f) : '');

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <PageHeader icon={<Upload />} title={t('title')} description={t('description')} />
      <TechnicianMatchCard />

      {done ? (
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />
            <div>
              <p className="font-medium">{t('done', done)}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <LinkButton href="/customers">{t('goCustomers')}</LinkButton>
                <Button variant="secondary" onClick={reset}>
                  {t('reset')}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader title={t('step1')} description={t('step1Hint')} />
          <div className="flex flex-col gap-4 p-5">
            {/* Denetim 24.12.2026 (urun-22): elle hazırlanacak dosya için boş şablonlar. */}
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="import-templates">
              <span className="text-muted">{t('templates')}</span>
              <a href="/api/v1/import/registry/template/customers" download className={buttonClass({ variant: 'secondary', size: 'sm' })}>
                <Download className="size-4" aria-hidden />
                {t('templateCustomers')}
              </a>
              <a href="/api/v1/import/registry/template/elevators" download className={buttonClass({ variant: 'secondary', size: 'sm' })}>
                <Download className="size-4" aria-hidden />
                {t('templateElevators')}
              </a>
            </div>
            <input
              ref={input}
              type="file"
              multiple
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              id="import-files"
              onChange={(e) => {
                setFiles(Array.from(e.target.files ?? []).slice(0, 2));
                setPreview(null);
              }}
            />
            <label htmlFor="import-files" className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-6 py-8 text-center hover:border-brand/50 hover:bg-brand-soft/30">
              <Upload className="size-6 text-muted" aria-hidden />
              <span className="font-medium text-brand">{t('choose')}</span>
              <span className="text-[0.8125rem] text-muted">.xlsx · .csv</span>
            </label>
            {files.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center gap-2 text-sm">
                    <FileSpreadsheet className="size-4 text-success" aria-hidden />
                    {f.name}
                    <span className="text-muted">({Math.ceil(f.size / 1024)} KB)</span>
                  </li>
                ))}
              </ul>
            )}
            <div>
              <Button onClick={runPreview} loading={busy} disabled={!files.length}>
                {t('preview')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {preview && (
        <Card>
          <CardHeader title={t('step2')} description={t('step2Hint')} />
          <div className="flex flex-col gap-5 p-5">
            <div className="overflow-x-auto">
              <table className="w-full max-w-lg text-sm">
                <thead>
                  <tr className="text-xs text-muted">
                    <th />
                    <th className="px-3 py-1.5 text-end font-medium">{t('customers')}</th>
                    <th className="px-3 py-1.5 text-end font-medium">{t('buildings')}</th>
                    <th className="px-3 py-1.5 text-end font-medium">{t('elevators')}</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  <tr className="border-t border-line">
                    <th className="py-2 pe-3 text-start font-medium">{t('found')}</th>
                    <td className="px-3 text-end">{preview.counts.customers}</td>
                    <td className="px-3 text-end">{preview.counts.buildings}</td>
                    <td className="px-3 text-end">{preview.counts.elevators}</td>
                  </tr>
                  <tr className="border-t border-line font-semibold">
                    <th className="py-2 pe-3 text-start">{t('willCreate')}</th>
                    <td className="px-3 text-end">{preview.newCounts.customers}</td>
                    <td className="px-3 text-end">{preview.newCounts.buildings}</td>
                    <td className="px-3 text-end">{preview.newCounts.elevators}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <Alert tone="brand">
              <p>{t('alreadyNote')}</p>
              <p className="mt-1">{t('passiveNote')}</p>
            </Alert>

            <section>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <AlertTriangle className="size-4 text-warning" aria-hidden />
                {t('warnings', { count: preview.warnings.length })}
              </h3>
              <p className="mt-0.5 text-[0.8125rem] text-muted">{preview.warnings.length ? t('warningsHint') : t('noWarnings')}</p>
              {preview.warnings.length > 0 && (
                <ul className="mt-3 max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
                  {(showAll ? preview.warnings : preview.warnings.slice(0, SHOW)).map((w, i) => (
                    <li key={i} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:gap-3">
                      <span className="shrink-0 text-[0.8125rem] text-muted sm:w-44">{t('row', { file: t(`file.${w.file}`), row: w.row })}</span>
                      <span>
                        {t(`warning.${w.code}`, {
                          name: w.params.name ?? '',
                          value: w.params.value ?? '',
                          code: w.params.code ?? '',
                          names: w.params.names ?? '',
                          firstRow: w.params.firstRow ?? '',
                          field: fieldLabel(w.params.field),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {!showAll && preview.warnings.length > SHOW && (
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAll(true)}>
                  +{preview.warnings.length - SHOW}
                </Button>
              )}
            </section>

            {preview.sample.length > 0 && (
              <section>
                <h3 className="text-sm font-semibold">{t('sample')}</h3>
                <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                  {preview.sample.slice(0, 10).map((c, i) => (
                    <li key={i}>
                      <span className="font-medium">{c.name}</span>
                      {c.code && <span className="text-muted"> ({c.code})</span>}
                      {c.buildings.length > 0 && (
                        <span className="text-muted"> — {c.buildings.map((b) => `${b.name}${b.region ? `, ${b.region}` : ''}: ${b.elevators}`).join(' · ')}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <Button
                disabled={!preview.newCounts.customers && !preview.newCounts.buildings && !preview.newCounts.elevators}
                onClick={() =>
                  confirm({
                    title: t('commit'),
                    description: t('commitConfirm', preview.newCounts),
                    confirmLabel: t('commit'),
                    run: async () => {
                      try {
                        await commit();
                      } catch (e) {
                        toast.error(errorText(e));
                      }
                    },
                  })
                }
              >
                {t('commit')}
              </Button>
              <Button variant="secondary" onClick={reset}>
                {t('reset')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
