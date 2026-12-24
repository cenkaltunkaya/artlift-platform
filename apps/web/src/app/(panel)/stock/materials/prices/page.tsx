'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Percent, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BackLink } from '@/components/registry/back-link';
import { Button, buttonClass } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Card, CardHeader, PageHeader } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';

type Change = { old: string | null; new: string | null };
type Row = { id?: string; code: string; name: string; salePrice?: Change; purchasePrice?: Change };
type BulkResult = { matched: number; toUpdate: number; noPrice: number; updated: number; sample: Row[] };
type ImportResult = { total: number; toUpdate: number; unchanged: number; updated: number; notFound: { row: number; code: string }[]; errors: { row: number; column: string; messageKey: string }[]; purchaseIgnored: boolean; sample: Row[] };

function Sample({ rows }: { rows: Row[] }) {
  const t = useTranslations('stock.prices');
  if (!rows.length) return null;
  const cell = (c?: Change) => (c ? `${c.old ?? '—'} → ${c.new ?? '—'}` : '—');
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <thead className="bg-canvas text-[0.8125rem] text-muted">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{t('colMaterial')}</th>
            <th className="px-3 py-2 text-end font-medium">{t('colSale')}</th>
            <th className="px-3 py-2 text-end font-medium">{t('colPurchase')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.code}>
              <td className="px-3 py-2">
                <span className="font-mono text-xs text-muted">{r.code}</span> {r.name}
              </td>
              <td className="px-3 py-2 text-end whitespace-nowrap tabular-nums">{cell(r.salePrice)}</td>
              <td className="px-3 py-2 text-end whitespace-nowrap tabular-nums">{cell(r.purchasePrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Denetim 24.12.2026 (urun-04): malzeme fiyatlarını topluca güncelleme (yüzdeyle ya da Excel'den). Önce önizleme, sonra kaydet. */
function Prices() {
  const t = useTranslations('stock.prices');
  const tAll = useTranslations();
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const params = useSearchParams();
  const categories = useQuery({ queryKey: ['material-categories'], queryFn: () => api<string[]>('/materials/categories'), staleTime: 60_000 });
  const withCost = can('stock.view_cost');
  const [category, setCategory] = useState(params.get('category') ?? '');
  const [target, setTarget] = useState<'SALE' | 'PURCHASE' | 'BOTH'>('SALE');
  const [percent, setPercent] = useState('');
  const [pre, setPre] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const pct = Number(percent.replace(',', '.'));
  const valid = percent.trim() !== '' && Number.isFinite(pct) && pct !== 0 && pct >= -90 && pct <= 1000;
  const body = (preview: boolean) => ({ ...(category ? { category } : { all: true }), target, percent: pct, preview });
  const run = async (preview: boolean) => {
    setBusy(true);
    try {
      const r = await post<BulkResult>('/material-prices/bulk', body(preview));
      if (preview) setPre(r);
      else {
        toast.success(t('updated', { count: r.updated }));
        setPre(null);
        setPercent('');
        void qc.invalidateQueries({ queryKey: ['materials'] });
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [imp, setImp] = useState<ImportResult | null>(null);
  const [impBusy, setImpBusy] = useState(false);
  const send = async (commit: boolean) => {
    if (!file) return;
    setImpBusy(true);
    try {
      const f = new FormData();
      f.append('file', file);
      const r = await api<ImportResult>(`/material-prices/import${commit ? '?commit=true' : ''}`, { method: 'POST', form: f });
      if (commit) {
        toast.success(t('updated', { count: r.updated }));
        setImp(null);
        setFile(null);
        if (input.current) input.current.value = '';
        void qc.invalidateQueries({ queryKey: ['materials'] });
      } else setImp(r);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setImpBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/stock/materials">{t('back')}</BackLink>
        <PageHeader icon={<Percent />} title={t('title')} description={t('description')} />
      </div>

      <Card>
        <CardHeader title={t('percentTitle')} description={t('percentHint')} />
        <div className="flex flex-col gap-4 p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('category')}>
              {(id) => (
                <Select id={id} value={category} onChange={(e) => (setCategory(e.target.value), setPre(null))}>
                  <option value="">{t('allMaterials')}</option>
                  {(categories.data ?? []).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('target')}>
              {(id) => (
                <Select id={id} value={target} onChange={(e) => (setTarget(e.target.value as typeof target), setPre(null))}>
                  <option value="SALE">{t('targetSale')}</option>
                  {withCost && <option value="PURCHASE">{t('targetPurchase')}</option>}
                  {withCost && <option value="BOTH">{t('targetBoth')}</option>}
                </Select>
              )}
            </Field>
            <Field label={t('percent')} hint={t('percentFieldHint')}>
              {(id, dd) => <Input id={id} aria-describedby={dd} inputMode="decimal" placeholder="10" value={percent} onChange={(e) => (setPercent(e.target.value), setPre(null))} />}
            </Field>
          </div>
          <div>
            <Button variant="secondary" onClick={() => run(true)} loading={busy && !pre} disabled={!valid}>
              {t('preview')}
            </Button>
          </div>
          {pre && (
            <div className="flex flex-col gap-3" data-testid="price-preview">
              <Alert tone={pre.toUpdate ? 'brand' : 'warning'}>{t('previewText', { count: pre.toUpdate, noPrice: pre.noPrice })}</Alert>
              <Sample rows={pre.sample} />
              {pre.toUpdate > pre.sample.length && <p className="text-[0.8125rem] text-muted">{t('more', { count: pre.toUpdate - pre.sample.length })}</p>}
              <div>
                <Button onClick={() => run(false)} loading={busy} disabled={!pre.toUpdate}>
                  {t('apply', { count: pre.toUpdate })}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title={t('excelTitle')}
          description={t('excelHint')}
          actions={
            <a href="/api/v1/material-prices/template" download className={buttonClass({ variant: 'secondary', size: 'sm' })}>
              <Download className="size-4" aria-hidden />
              {t('template')}
            </a>
          }
        />
        <div className="flex flex-col gap-4 p-5">
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            id="price-file"
            onChange={(e) => (setFile(e.target.files?.[0] ?? null), setImp(null))}
          />
          <label htmlFor="price-file" className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-6 py-6 text-center hover:border-brand/50 hover:bg-brand-soft/30">
            <Upload className="size-6 text-muted" aria-hidden />
            <span className="font-medium text-brand">{t('choose')}</span>
            <span className="text-[0.8125rem] text-muted">.xlsx · .csv</span>
          </label>
          {file && (
            <p className="flex min-w-0 items-center gap-2 text-sm">
              <FileSpreadsheet className="size-4 shrink-0 text-success" aria-hidden />
              <span className="truncate">{file.name}</span>
            </p>
          )}
          <div>
            <Button variant="secondary" onClick={() => send(false)} loading={impBusy && !imp} disabled={!file}>
              {t('preview')}
            </Button>
          </div>
          {imp && (
            <div className="flex flex-col gap-3" data-testid="price-import-preview">
              <Alert tone={imp.errors.length ? 'danger' : imp.toUpdate ? 'brand' : 'warning'}>{t('importText', { count: imp.toUpdate, unchanged: imp.unchanged, notFound: imp.notFound.length })}</Alert>
              {imp.purchaseIgnored && <Alert tone="warning">{t('purchaseIgnored')}</Alert>}
              {imp.notFound.length > 0 && <p className="text-[0.8125rem] break-words text-muted">{t('notFoundCodes', { codes: imp.notFound.slice(0, 30).map((n) => n.code).join(', ') })}</p>}
              {imp.errors.length > 0 && (
                <ul className="text-[0.8125rem] text-danger">
                  {imp.errors.slice(0, 20).map((e, i) => (
                    <li key={i}>{t('rowError', { row: e.row, column: e.column, message: tAll.has(e.messageKey) ? tAll(e.messageKey) : e.messageKey })}</li>
                  ))}
                </ul>
              )}
              <Sample rows={imp.sample} />
              <div>
                <Button onClick={() => send(true)} loading={impBusy} disabled={!imp.toUpdate || imp.errors.length > 0}>
                  {t('apply', { count: imp.toUpdate })}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

export default function MaterialPricesPage() {
  return (
    <Suspense>
      <Prices />
    </Suspense>
  );
}
