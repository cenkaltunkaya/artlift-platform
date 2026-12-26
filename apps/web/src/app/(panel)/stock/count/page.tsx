'use client';
import { formatDecimalInput } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Trash2, ClipboardList, Search, RotateCcw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Qty } from '@/components/stock/badges';
import { MaterialSearch, type PickedMaterial } from '@/components/stock/material-search';
import { ScanButton } from '@/components/stock/scan-dialog';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { depotOption, toNumber, useStockFormat, type Depot, type DepotDetail, type Movement } from '@/lib/stock';

type Row = PickedMaterial & { current: number; counted: string };
type Result = { counted: number; differences: number; movement: Movement | null };
type View = 'all' | 'uncounted' | 'diff';

/** Yarım kalan sayım telefonda saklanır (çağrı gelse, sayfa kapansa da kaybolmaz). Depo başına bir taslak. */
const draftKey = (depotId: string) => `artlift.stockCount.${depotId}`;
type Draft = { counted: Record<string, string>; extra: PickedMaterial[]; savedAt: string };
function readDraft(depotId: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(depotId));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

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
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('all');
  const [restored, setRestored] = useState(false);
  const depots = useQuery({ queryKey: ['depots', 'false'], queryFn: () => api<Depot[]>('/depots?archived=false') });
  useEffect(() => {
    if (!depotId && depots.data?.length) setDepotId((depots.data.find((d) => d.isDefault) ?? depots.data[0]!).id);
  }, [depots.data, depotId]);
  const depot = useQuery({ queryKey: ['depot', depotId], queryFn: () => api<DepotDetail>(`/depots/${depotId}`), enabled: !!depotId });
  useEffect(() => {
    if (!depot.data) return;
    const base: Row[] = depot.data.items.map((i) => ({ id: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, current: i.quantity, counted: '' }));
    const draft = readDraft(depotId);
    if (draft) {
      for (const m of draft.extra) if (!base.some((r) => r.id === m.id)) base.push({ ...m, current: 0, counted: '' });
      for (const r of base) r.counted = draft.counted[r.id] ?? '';
    }
    setRestored(!!draft && Object.values(draft.counted).some((v) => v.trim() !== ''));
    setRows(base);
  }, [depot.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Her değişiklikte taslak saklanır; hiçbir şey girilmemişse taslak silinir.
  useEffect(() => {
    if (!depotId || !depot.data) return;
    const counted = Object.fromEntries(rows.filter((r) => r.counted.trim() !== '').map((r) => [r.id, r.counted]));
    const known = new Set(depot.data.items.map((i) => i.material.id));
    const extra = rows.filter((r) => !known.has(r.id)).map(({ id, code, name, unit }) => ({ id, code, name, unit }));
    if (!Object.keys(counted).length && !extra.length) localStorage.removeItem(draftKey(depotId));
    else localStorage.setItem(draftKey(depotId), JSON.stringify({ counted, extra, savedAt: new Date().toISOString() } satisfies Draft));
  }, [rows, depotId, depot.data]);

  const clearDraft = () => {
    localStorage.removeItem(draftKey(depotId));
    setRestored(false);
    setRows((rs) => rs.filter((r) => depot.data?.items.some((i) => i.material.id === r.id)).map((r) => ({ ...r, counted: '' })));
  };

  // Okutulan malzeme: listedeyse süzgeç temizlenir ve miktar kutusuna gidilir; değilse listeye eklenir.
  const focusRow = (id: string) =>
    setTimeout(() => {
      const el = document.getElementById(`counted-${id}`) as HTMLInputElement | null;
      el?.scrollIntoView({ block: 'center' });
      el?.focus();
    }, 50);
  const onScan = (m: PickedMaterial) => {
    setQ('');
    setView('all');
    setRows((rs) => (rs.some((r) => r.id === m.id) ? rs : [...rs, { id: m.id, code: m.code, name: m.name, unit: m.unit, current: 0, counted: '' }]));
    focusRow(m.id);
  };

  const set = (i: number, counted: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, counted } : r)));
  const entered = rows.filter((r) => r.counted.trim() !== '');
  const invalid = entered.some((r) => !(toNumber(r.counted) >= 0));
  const diffs = entered.filter((r) => toNumber(r.counted) !== r.current);
  // Listede arama ve süzgeç: rafın önünde "fotosel" yazınca yalnız o satır kalır.
  const needle = q.trim().toLocaleLowerCase('tr');
  const shown = useMemo(
    () =>
      rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => {
          const has = r.counted.trim() !== '';
          if (view === 'uncounted' && has) return false;
          if (view === 'diff' && !(has && toNumber(r.counted) !== r.current)) return false;
          return !needle || `${r.name} ${r.code}`.toLocaleLowerCase('tr').includes(needle);
        }),
    [rows, view, needle],
  );

  const submit = async () => {
    try {
      const r = await post<Result>('/stock/counts', { depotId, lines: entered.map((e) => ({ materialId: e.id, countedQuantity: toNumber(e.counted) })) });
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['materials'] });
      void qc.invalidateQueries({ queryKey: ['material'] });
      void qc.invalidateQueries({ queryKey: ['depots'] });
      void qc.invalidateQueries({ queryKey: ['stock-movements'] });
      localStorage.removeItem(draftKey(depotId));
      setRestored(false);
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
            {restored && (
              <div className="flex items-center gap-3 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">{t('draftRestored')}</span>
                <Button size="sm" variant="ghost" onClick={clearDraft}>
                  <RotateCcw className="size-4" aria-hidden />
                  {t('draftClear')}
                </Button>
              </div>
            )}
            {rows.length > 0 && (
              <ListBar className="py-2 max-sm:-my-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                    <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('filterSearch')} aria-label={t('filterSearch')} className="h-11 ps-9 sm:h-10" />
                  </div>
                  <ScanButton onFound={onScan} />
                </div>
                <div role="group" aria-label={t('filterView')} className="grid grid-cols-3 gap-1 rounded-lg bg-canvas p-1 ring-1 ring-line ring-inset">
                  {(['all', 'uncounted', 'diff'] as const).map((v) => {
                    const n = v === 'all' ? rows.length : v === 'uncounted' ? rows.length - entered.length : diffs.length;
                    return (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={view === v}
                        onClick={() => setView(v)}
                        className={cn('h-9 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors', view === v ? 'bg-surface font-medium shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink')}
                      >
                        {t(`view.${v}`)} <span className="tabular-nums">{n}</span>
                      </button>
                    );
                  })}
                </div>
              </ListBar>
            )}
            {rows.length === 0 ? (
              <EmptyState title={t('emptyDepot')} description={t('emptyDepotHint')} />
            ) : shown.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-sm text-muted">{t('filterEmpty')}</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {shown.map(({ r, i }) => {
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
                        <Button variant="ghost" size="touch" aria-label={t('sameAs', { name: r.name })} title={t('same')} onClick={() => set(i, formatDecimalInput(r.current, locale, 0))}>
                          <Check className="size-4" aria-hidden />
                        </Button>
                        <span className="flex items-center gap-2">
                          <Input id={`counted-${r.id}`} name={`counted-${r.id}`} aria-label={t('countedOf', { name: r.name })} inputMode="decimal" value={r.counted} onChange={(e) => set(i, e.target.value)} className="h-11 w-24! text-end tabular-nums" aria-invalid={has && !(n >= 0)} />
                          <span className="w-12 text-sm text-muted">{f.unit(r.unit)}</span>
                        </span>
                        {r.current === 0 && (
                          <Button variant="ghost" size="touch" aria-label={t('remove', { name: r.name })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {depotId && rows.length === 0 && <ScanButton onFound={onScan} className="self-start" />}
            {depotId && (
              <MaterialSearch
                label={t('addMaterial')}
                exclude={rows.map((r) => r.id)}
                closeOnPick
                onPick={(m) => {
                  setRows((rs) => [...rs, { ...m, current: 0, counted: '' }]);
                  setTimeout(() => document.getElementById(`counted-${m.id}`)?.focus(), 60);
                }}
              />
            )}
          </div>
        )}
      </Card>
      {invalid && <Alert>{t('invalid')}</Alert>}

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div className="flex items-center justify-end gap-3">
          <p className="me-auto text-note text-muted">{t('summary', { entered: entered.length, differences: diffs.length })}</p>
          <Button
            size="lg" className="px-6"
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
