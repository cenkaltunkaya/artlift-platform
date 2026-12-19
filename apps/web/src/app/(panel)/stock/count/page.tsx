'use client';
import { formatDecimalInput } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Trash2, ClipboardList } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Qty } from '@/components/stock/badges';
import { MaterialSearch, type PickedMaterial } from '@/components/stock/material-search';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { depotOption, toNumber, useStockFormat, type Depot, type DepotDetail, type Movement } from '@/lib/stock';

type Row = PickedMaterial & { current: number; counted: string };
type Result = { counted: number; differences: number; movement: Movement | null };

/**
 * Sayım: depo seçilir, sayılan miktarlar girilir. Boş bırakılan satır sayılmamış sayılır ve değişmez;
 * yalnızca farklar hareket olarak yazılır.
 */
function CountForm() {
  const t = useTranslations('stock.count');
  const locale = useLocale();
  const params = useSearchParams();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useStockFormat();
  const { confirm, dialog } = useConfirm();
  const [depotId, setDepotId] = useState(params.get('depot') ?? '');
  const [rows, setRows] = useState<Row[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const depots = useQuery({ queryKey: ['depots', 'false'], queryFn: () => api<Depot[]>('/depots?archived=false') });
  useEffect(() => {
    if (!depotId && depots.data?.length) setDepotId((depots.data.find((d) => d.isDefault) ?? depots.data[0]!).id);
  }, [depots.data, depotId]);
  const depot = useQuery({ queryKey: ['depot', depotId], queryFn: () => api<DepotDetail>(`/depots/${depotId}`), enabled: !!depotId });
  useEffect(() => {
    if (depot.data) setRows(depot.data.items.map((i) => ({ id: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, current: i.quantity, counted: '' })));
  }, [depot.data]);

  const set = (i: number, counted: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, counted } : r)));
  const entered = rows.filter((r) => r.counted.trim() !== '');
  const invalid = entered.some((r) => !(toNumber(r.counted) >= 0));
  const diffs = entered.filter((r) => toNumber(r.counted) !== r.current);

  const submit = async () => {
    try {
      const r = await post<Result>('/stock/counts', { depotId, lines: entered.map((e) => ({ materialId: e.id, countedQuantity: toNumber(e.counted) })) });
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['materials'] });
      void qc.invalidateQueries({ queryKey: ['material'] });
      void qc.invalidateQueries({ queryKey: ['depots'] });
      void qc.invalidateQueries({ queryKey: ['stock-movements'] });
      await qc.invalidateQueries({ queryKey: ['depot'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  if (result)
    return (
      <div className="flex flex-col gap-6">
        <PageHeader icon={<ClipboardList />} title={t('title')} />
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{t('done', { counted: result.counted, differences: result.differences })}</p>
              {result.movement ? (
                <>
                  <ul className="mt-3 divide-y divide-line rounded-lg border border-line text-sm">
                    {result.movement.lines.map((l) => (
                      <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate">{l.material.name}</span>
                        <span className="text-xs text-muted">
                          {t('fromTo', { from: f.qty(l.expectedQuantity), to: f.qty(l.countedQuantity) })}
                        </span>
                        <span className={l.quantity > 0 ? 'text-success' : 'text-danger'}>
                          {l.quantity > 0 ? '+' : ''}
                          <Qty value={l.quantity} unit={l.material.unit} className={l.quantity > 0 ? 'text-success' : ''} />
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Link href={`/stock/movements/${result.movement.id}`} className="mt-3 inline-block text-sm text-brand hover:underline">
                    {t('openMovement', { number: result.movement.number })}
                  </Link>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">{t('noDifference')}</p>
              )}
              <div className="mt-4">
                <Button variant="secondary" onClick={() => setResult(null)}>
                  {t('again')}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );

  return (
    <div className="flex flex-col gap-5 pb-24">
      {dialog}
      <PageHeader icon={<ClipboardList />} title={t('title')} description={t('description')} />
      <Card className="p-4 sm:p-5">
        <Field label={t('depot')}>
          {(id) => (
            <Select id={id} value={depotId} onChange={(e) => setDepotId(e.target.value)} className="sm:max-w-md">
              {(depots.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {depotOption(d)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>

      <Card>
        <CardHeader title={t('items')} description={t('itemsHint')} />
        {depot.isLoading ? (
          <Skeleton className="m-4 h-32" />
        ) : (
          <div className="flex flex-col gap-3 p-4 sm:p-5">
            {rows.length === 0 ? (
              <EmptyState title={t('emptyDepot')} description={t('emptyDepotHint')} />
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {rows.map((r, i) => {
                  const n = toNumber(r.counted);
                  const has = r.counted.trim() !== '';
                  const diff = has && n >= 0 ? n - r.current : null;
                  return (
                    <li key={r.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 p-3', diff !== null && diff !== 0 && 'bg-warning-soft/40')}>
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="truncate font-medium">{r.name}</p>
                        <p className="text-xs text-muted">
                          {r.code} · {t('current')}: <Qty value={r.current} unit={r.unit} />
                          {diff !== null && diff !== 0 && (
                            <span className={cn('ms-2 font-medium', diff > 0 ? 'text-success' : 'text-danger')}>
                              {t('diff', { diff: `${diff > 0 ? '+' : ''}${f.qty(diff)}` })}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button variant="ghost" className="h-11" aria-label={t('sameAs', { name: r.name })} title={t('same')} onClick={() => set(i, formatDecimalInput(r.current, locale, 0))}>
                          <Check className="size-4" aria-hidden />
                        </Button>
                        <span className="flex items-center gap-2">
                          <Input id={`counted-${r.id}`} name={`counted-${r.id}`} aria-label={t('countedOf', { name: r.name })} inputMode="decimal" value={r.counted} onChange={(e) => set(i, e.target.value)} className="h-11 w-24! text-end tabular-nums" placeholder={f.qty(r.current)} aria-invalid={has && !(n >= 0)} />
                          <span className="w-12 text-sm text-muted">{f.unit(r.unit)}</span>
                        </span>
                        {r.current === 0 && (
                          <Button variant="ghost" className="h-11" aria-label={t('remove', { name: r.name })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {depotId && (
              <MaterialSearch
                label={t('addMaterial')}
                exclude={rows.map((r) => r.id)}
                onPick={(m) => setRows((rs) => [...rs, { ...m, current: 0, counted: '' }])}
              />
            )}
          </div>
        )}
      </Card>
      {invalid && <Alert>{t('invalid')}</Alert>}

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:ps-68 flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div className="flex items-center justify-end gap-3">
          <p className="me-auto text-[13px] text-muted">{t('summary', { entered: entered.length, differences: diffs.length })}</p>
          <Button
            className="h-12 px-6 text-base"
            disabled={!entered.length || invalid}
            onClick={() => confirm({ title: t('submit'), description: t('confirm', { entered: entered.length, differences: diffs.length }), confirmLabel: t('submit'), run: submit })}
          >
            {t('submit')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function CountPage() {
  return (
    <Suspense>
      <CountForm />
    </Suspense>
  );
}
