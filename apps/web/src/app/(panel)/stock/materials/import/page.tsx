'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useStockFormat } from '@/lib/stock';
import type { StockUnit } from '@artlift/shared';

type Preview = {
  total: number;
  toCreate: number;
  withOpening: number;
  skipped: { row: number; code: string | null }[];
  errors: { row: number; column: string; messageKey: string }[];
  sample: { row: number; code: string | null; name: string; category: string | null; unit: StockUnit; openingQuantity: number | null }[];
};
type Done = { created: number; skipped: number; openingMovement: string | null };

function formOf(file: File) {
  const f = new FormData();
  f.append('file', file);
  return f;
}

/** Malzeme listesini Excel şablonuyla yükleme: şablon → dosya → önizleme → kaydet. */
export default function MaterialImportPage() {
  const t = useTranslations('stock.import');
  const tAll = useTranslations();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useStockFormat();
  const { confirm, dialog } = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setDone(null);
    if (input.current) input.current.value = '';
  };

  const runPreview = async () => {
    if (!file) return;
    setBusy(true);
    try {
      setPreview(await api<Preview>('/materials/import/preview', { method: 'POST', form: formOf(file) }));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    try {
      const r = await api<Done>('/materials/import/commit', { method: 'POST', form: formOf(file) });
      setDone(r);
      setPreview(null);
      void qc.invalidateQueries({ queryKey: ['materials'] });
      void qc.invalidateQueries({ queryKey: ['material-categories'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <div>
        <BackLink href="/stock/materials">{t('back')}</BackLink>
        <PageHeader icon={<Upload />} title={t('title')} description={t('description')} />
      </div>

      {done ? (
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />
            <div>
              <p className="font-medium">{t('done', { created: done.created, skipped: done.skipped })}</p>
              {done.openingMovement && <p className="mt-1 text-sm text-muted">{t('doneOpening', { number: done.openingMovement })}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/stock/materials">
                  <Button>{t('goMaterials')}</Button>
                </Link>
                <Button variant="secondary" onClick={reset}>
                  {t('reset')}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={t('step1')}
            description={t('step1Hint')}
            actions={
              <a href="/api/v1/materials/import/template" download>
                <Button variant="secondary" size="sm">
                  <Download className="size-4" aria-hidden />
                  {t('template')}
                </Button>
              </a>
            }
          />
          <div className="flex flex-col gap-4 p-5">
            <input
              ref={input}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              id="material-file"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setPreview(null);
              }}
            />
            <label
              htmlFor="material-file"
              className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-6 py-8 text-center hover:border-brand/50 hover:bg-brand-soft/30"
            >
              <Upload className="size-6 text-muted" aria-hidden />
              <span className="font-medium text-brand">{t('choose')}</span>
              <span className="text-[13px] text-muted">.xlsx · .csv</span>
            </label>
            {file && (
              <p className="flex items-center gap-2 text-sm">
                <FileSpreadsheet className="size-4 text-success" aria-hidden />
                {file.name}
                <span className="text-muted">({Math.ceil(file.size / 1024)} KB)</span>
              </p>
            )}
            <div>
              <Button onClick={runPreview} loading={busy} disabled={!file}>
                {t('preview')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {preview && (
        <Card>
          <CardHeader title={t('step2')} />
          <div className="flex flex-col gap-5 p-5">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['total', preview.total],
                  ['toCreate', preview.toCreate],
                  ['withOpening', preview.withOpening],
                  ['skipped', preview.skipped.length],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-line p-3">
                  <dt className="text-xs text-muted">{t(`count.${k}`)}</dt>
                  <dd className="mt-0.5 text-xl font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            {preview.skipped.length > 0 && <Alert tone="brand">{t('skippedNote')}</Alert>}

            <section>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <AlertTriangle className={preview.errors.length ? 'size-4 text-danger' : 'size-4 text-success'} aria-hidden />
                {t('errors', { count: preview.errors.length })}
              </h3>
              {preview.errors.length > 0 ? (
                <>
                  <p className="mt-0.5 text-[13px] text-muted">{t('errorsHint')}</p>
                  <ul className="mt-3 max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
                    {preview.errors.slice(0, 300).map((e, i) => (
                      <li key={i} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:gap-3">
                        <span className="shrink-0 text-[13px] text-muted sm:w-48">{t('rowColumn', { row: e.row, column: e.column })}</span>
                        <span className="text-danger">{tAll.has(e.messageKey) ? tAll(e.messageKey) : tAll('errors.invalid')}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="mt-0.5 text-[13px] text-muted">{t('noErrors')}</p>
              )}
            </section>

            {preview.sample.length > 0 && (
              <section>
                <h3 className="text-sm font-semibold">{t('sample')}</h3>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line text-xs text-muted">
                        <th className="py-1.5 pe-3 text-start font-medium">{t('col.code')}</th>
                        <th className="py-1.5 pe-3 text-start font-medium">{t('col.name')}</th>
                        <th className="py-1.5 pe-3 text-start font-medium">{t('col.category')}</th>
                        <th className="py-1.5 text-end font-medium">{t('col.opening')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {preview.sample.slice(0, 10).map((r) => (
                        <tr key={r.row}>
                          <td className="py-1.5 pe-3 text-muted">{r.code ?? t('autoCode')}</td>
                          <td className="py-1.5 pe-3">{r.name}</td>
                          <td className="py-1.5 pe-3 text-muted">{r.category ?? '—'}</td>
                          <td className="py-1.5 text-end">{r.openingQuantity ? f.qtyUnit(r.openingQuantity, r.unit) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <Button
                disabled={preview.errors.length > 0 || preview.toCreate === 0}
                onClick={() =>
                  confirm({
                    title: t('commit'),
                    description: t('commitConfirm', { count: preview.toCreate, opening: preview.withOpening }),
                    confirmLabel: t('commit'),
                    run: commit,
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
