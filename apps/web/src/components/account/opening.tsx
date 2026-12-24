'use client';
import type { OpeningRowStatus } from '@artlift/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CalendarDays, Check, CheckCircle2, Columns3, Copy, Eye, SkipForward, UserSearch, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, FormActions, FormSection, StatTile } from '@/components/ui/misc';
import { OPENING_MATCHED, type OpeningImport, type OpeningMappingValue, type OpeningRow } from '@/lib/account';
import { post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { todayIso, useDay } from '@/lib/quotes';
import { BalanceText, CustomerSearch } from './parts';

export const suggestKey = (id: string) => `artlift.opening-suggest.${id}`;

const STEPS = ['file', 'columns', 'preview', 'confirm'] as const;

/** Sihirbaz adımları (telefonda yalnızca numara + geçerli adımın adı). */
export function OpeningSteps({ current }: { current: number }) {
  const t = useTranslations('account.opening.steps');
  return (
    <ol className="flex items-center gap-2" aria-label={t('label')}>
      {STEPS.map((s, i) => (
        <li key={s} aria-current={i === current ? 'step' : undefined} className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
              i < current ? 'bg-success text-white' : i === current ? 'bg-brand text-on-brand' : 'bg-canvas text-muted ring-1 ring-line',
            )}
          >
            {i < current ? <Check className="size-4" aria-hidden /> : i + 1}
          </span>
          <span className={cn('truncate text-sm', i === current ? 'font-medium' : 'hidden text-muted sm:inline')}>{t(s)}</span>
          {i < STEPS.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-line sm:block" />}
        </li>
      ))}
    </ol>
  );
}

/** Başlıklardan tahmin (sunucudaki öneriyle aynı mantık; yalnızca öneri yoksa). */
export function guessMapping(headers: string[]): OpeningMappingValue {
  const find = (...names: string[]) => headers.find((h) => names.includes(h)) ?? headers.find((h) => names.some((n) => h.includes(n))) ?? null;
  const balance = find('bakiye', 'net bakiye', 'kalan', 'balance');
  return {
    code: find('cari kodu', 'cari kod', 'hesap kodu', 'kod', 'code'),
    name: find('unvan', 'cari unvani', 'cari adi', 'hesap adi', 'firma', 'ad', 'name'),
    taxNumber: find('vergi no', 'vergi numarasi', 'vkn', 'tckn', 'vergi kimlik no', 'tax number'),
    balance,
    debit: balance ? null : find('borc', 'borc toplami', 'debit'),
    credit: balance ? null : find('alacak', 'alacak toplami', 'credit'),
  };
}

type Key = 'code' | 'name' | 'taxNumber' | 'balance' | 'debit' | 'credit';

/** 2. adım: sütun eşleme + açılış tarihi. Seçim sunucuda hatırlanır. */
export function MappingStep({ imp, initial, onDone, onCancel }: { imp: OpeningImport; initial: OpeningMappingValue; onDone: (v: OpeningImport) => void; onCancel?: () => void }) {
  const t = useTranslations('account.opening');
  const errorText = useErrorText();
  const [m, setM] = useState<OpeningMappingValue>(initial);
  const [mode, setMode] = useState<'balance' | 'split'>(initial.balance || (!initial.debit && !initial.credit) ? 'balance' : 'split');
  const [date, setDate] = useState(imp.openingDate ?? todayIso());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: Key, v: string) => setM((x) => ({ ...x, [k]: v || null }));

  const run = async () => {
    setBusy(true);
    setErrors({});
    const mapping = { code: m.code ?? null, name: m.name ?? null, taxNumber: m.taxNumber ?? null, ...(mode === 'balance' ? { balance: m.balance ?? null, debit: null, credit: null } : { balance: null, debit: m.debit ?? null, credit: m.credit ?? null }) };
    try {
      onDone(await post<OpeningImport>(`/account/opening-imports/${imp.id}/preview`, { mapping, openingDate: date }));
    } catch (e) {
      const f = (e as { body?: { fields?: Record<string, string> } }).body?.fields;
      if (f) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(f)) out[k.replace(/^mapping\./, '')] = v;
        setErrors(out);
      } else toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const col = (k: Key, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errors[k]}>
      {(id, d) => (
        <Select id={id} aria-describedby={d} aria-invalid={!!errors[k]} value={m[k] ?? ''} onChange={(e) => set(k, e.target.value)}>
          <option value="">{t('noColumn')}</option>
          {imp.headers.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  const shown = [m.code, m.name, m.taxNumber, ...(mode === 'balance' ? [m.balance] : [m.debit, m.credit])].filter((x): x is string => !!x);

  return (
    <Card>
      <FormSection icon={<Columns3 />} title={t('mapTitle')} description={t('mapText')}>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {col('code', t('col.code'), t('col.codeHint'))}
            {col('taxNumber', t('col.taxNumber'))}
            {col('name', t('col.name'))}
          </div>
          {errors.balance === undefined && errors.code && <p className="text-[0.8125rem] text-danger">{t('needKey')}</p>}
          <div role="radiogroup" aria-label={t('amountMode')} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(['balance', 'split'] as const).map((k) => (
              <label key={k} className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm', mode === k ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line')}>
                <input type="radio" className="accent-(--color-brand)" checked={mode === k} onChange={() => setMode(k)} />
                <span>
                  <span className="block font-medium">{t(`mode.${k}`)}</span>
                  <span className="block text-[0.8125rem] text-muted">{t(`mode.${k}Hint`)}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {mode === 'balance' ? (
              col('balance', t('col.balance'), t('col.balanceHint'))
            ) : (
              <>
                {col('debit', t('col.debit'))}
                {col('credit', t('col.credit'))}
              </>
            )}
          </div>
        </div>
      </FormSection>
      <FormSection icon={<CalendarDays />} title={t('dateTitle')} description={t('dateText')}>
        <Field label={t('openingDate')} error={errors.openingDate} className="sm:max-w-xs">
          {(id, d) => <Input id={id} aria-describedby={d} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
      </FormSection>
      <FormSection icon={<Eye />} title={t('sampleTitle')} description={t('sampleText', { rows: imp.rowCount })}>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-start text-xs text-muted">
              <tr>
                {(shown.length ? shown : imp.headers.slice(0, 5)).map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {imp.sample.slice(0, 4).map((r, i) => (
                <tr key={i}>
                  {(shown.length ? shown : imp.headers.slice(0, 5)).map((h) => (
                    <td key={h} className="px-3 py-2 whitespace-nowrap">
                      {r[h] === null || r[h] === undefined ? '—' : String(r[h])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FormSection>
      <FormActions>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            {t('back')}
          </Button>
        )}
        <Button loading={busy} onClick={run}>
          <Eye className="size-4" aria-hidden />
          {t('preview')}
        </Button>
      </FormActions>
    </Card>
  );
}

type Group = 'matched' | 'manual' | 'unmatched' | 'already' | 'zero' | 'invalid' | 'skipped' | 'written';
const GROUP_OF: Record<OpeningRowStatus, Group> = {
  MATCHED_CODE: 'matched',
  MATCHED_TAX: 'matched',
  MATCHED_NAME: 'matched',
  MANUAL: 'manual',
  UNMATCHED: 'unmatched',
  SKIPPED: 'skipped',
  ALREADY: 'already',
  ZERO: 'zero',
  INVALID: 'invalid',
  WRITTEN: 'written',
};
const TONE: Record<Group, 'success' | 'brand' | 'danger' | 'neutral' | 'warning'> = {
  matched: 'success',
  manual: 'brand',
  unmatched: 'danger',
  already: 'warning',
  zero: 'neutral',
  invalid: 'danger',
  skipped: 'neutral',
  written: 'success',
};

/** 3–4. adım: önizleme (sayılar, elle eşleştirme / atlama) ve onay. */
export function PreviewStep({ imp, onChange, onRemap }: { imp: OpeningImport; onChange: (v: OpeningImport) => void; onRemap: () => void }) {
  const t = useTranslations('account.opening');
  const qc = useQueryClient();
  const day = useDay();
  const errorText = useErrorText();
  const [filter, setFilter] = useState<Group | null>(imp.counts.UNMATCHED ? 'unmatched' : null);
  const [pick, setPick] = useState<OpeningRow | null>(null);
  const [busyRow, setBusyRow] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ written: number; already: number } | null>(null);

  const count = (g: Group) => imp.rows.filter((r) => GROUP_OF[r.status] === g).length;
  const toWrite = imp.rows.filter((r) => OPENING_MATCHED.includes(r.status));
  const totalCents = toWrite.reduce((s, r) => s + Math.round(Number(r.amount ?? 0) * 100), 0);
  const total = (totalCents / 100).toFixed(2);
  const rows = filter ? imp.rows.filter((r) => GROUP_OF[r.status] === filter) : imp.rows;
  const takenIds = imp.rows.filter((r) => r.customerId && (OPENING_MATCHED.includes(r.status) || r.status === 'WRITTEN' || r.status === 'ALREADY')).map((r) => r.customerId!);

  const setRow = async (row: OpeningRow, body: { customerId?: string; skip?: boolean }) => {
    setBusyRow(row.row);
    try {
      onChange(await post<OpeningImport>(`/account/opening-imports/${imp.id}/rows/${row.row}`, body));
      setPick(null);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusyRow(null);
    }
  };

  const commit = async () => {
    setBusy(true);
    try {
      const r = await post<OpeningImport>(`/account/opening-imports/${imp.id}/commit`);
      onChange(r);
      setResult({ written: r.written ?? 0, already: r.already ?? 0 });
      setConfirm(false);
      setFilter(r.counts.UNMATCHED ? 'unmatched' : null);
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const tiles: { g: Group; icon: React.ReactNode }[] = [
    { g: 'matched', icon: <CheckCircle2 /> },
    { g: 'manual', icon: <UserSearch /> },
    { g: 'unmatched', icon: <AlertCircle /> },
    { g: 'already', icon: <Copy /> },
    { g: 'zero', icon: <XCircle /> },
    { g: 'skipped', icon: <SkipForward /> },
    { g: 'invalid', icon: <XCircle /> },
    { g: 'written', icon: <Check /> },
  ];

  return (
    <div className="flex flex-col gap-4 pb-4">
      {result && (
        <Alert tone="success">
          {t('committed', { written: result.written, already: result.already })}
          {count('unmatched') > 0 && ` ${t('committedUnmatched', { count: count('unmatched') })}`}
        </Alert>
      )}
      <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
        <span className="text-muted">{t('previewFor', { date: day(imp.openingDate), file: imp.fileName })}</span>
        <Button size="sm" variant="ghost" className="ms-auto" onClick={onRemap}>
          <Columns3 className="size-4" aria-hidden />
          {t('remap')}
        </Button>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles
          .filter((x) => count(x.g) > 0 || ['matched', 'unmatched'].includes(x.g))
          .map((x) => (
            <StatTile
              key={x.g}
              icon={x.icon}
              tone={TONE[x.g]}
              alert={x.g === 'unmatched' && count('unmatched') > 0}
              label={t(`group.${x.g}`)}
              value={count(x.g)}
              pressed={filter === x.g}
              onClick={() => setFilter(filter === x.g ? null : x.g)}
            />
          ))}
      </div>

      <Card>
        <CardHeader title={filter ? t(`group.${filter}`) : t('allRows')} description={filter ? undefined : t('rowsCount', { count: imp.rows.length })} actions={filter && <Button size="sm" variant="ghost" onClick={() => setFilter(null)}>{t('showAll')}</Button>} />
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const g = GROUP_OF[r.status];
            const editable = ['matched', 'manual', 'unmatched', 'skipped'].includes(g);
            return (
              <li key={r.row} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted tabular-nums">{t('rowNo', { row: r.row })}</span>
                    <span className="font-medium">{r.name ?? r.code ?? '—'}</span>
                    <Badge tone={TONE[g]}>{t(`status.${r.status}`)}</Badge>
                  </span>
                  <span className="block text-[0.8125rem] text-muted">
                    {[r.code && t('codeIs', { code: r.code }), r.taxNumber && t('taxIs', { tax: r.taxNumber }), r.note && t(`note.${r.note as 'AMBIGUOUS_TAX'}`)].filter(Boolean).join(' · ')}
                  </span>
                  {r.customerName && (
                    <span className="block text-[0.8125rem]">
                      → <span className="font-medium">{r.customerName}</span>
                      {r.entryNumber && <span className="ms-2 font-mono text-xs text-muted">{r.entryNumber}</span>}
                    </span>
                  )}
                </span>
                <span className="sm:w-40 sm:text-end">{r.amount ? <BalanceText value={r.amount} /> : '—'}</span>
                {editable && (
                  <span className="grid grid-cols-2 gap-2 sm:flex">
                    <Button size="sm" variant="secondary" className="h-10 sm:h-8" onClick={() => setPick(r)} disabled={busyRow === r.row}>
                      <UserSearch className="size-4" aria-hidden />
                      {g === 'unmatched' || g === 'skipped' ? t('pickCustomer') : t('changeCustomer')}
                    </Button>
                    {g !== 'skipped' && (
                      <Button size="sm" variant="ghost" className="h-10 sm:h-8" loading={busyRow === r.row} onClick={() => void setRow(r, { skip: true })}>
                        <SkipForward className="size-4" aria-hidden />
                        {t('skip')}
                      </Button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <div className="sticky bottom-(--tabbar-h) z-10 flex flex-col gap-2 rounded-xl border border-line bg-surface/95 p-3 backdrop-blur sm:flex-row sm:items-center">
        <span className="flex-1 text-sm">
          {t('toWrite', { count: toWrite.length })} · <BalanceText value={total} />
        </span>
        <Button className="h-12 sm:h-10" disabled={!toWrite.length} onClick={() => setConfirm(true)}>
          <Check className="size-4" aria-hidden />
          {t('commit', { count: toWrite.length })}
        </Button>
      </div>

      <Dialog open={!!pick} onOpenChange={(o) => !o && setPick(null)} title={t('pickTitle', { row: pick?.row ?? 0 })} description={pick ? [pick.name, pick.code, pick.taxNumber].filter(Boolean).join(' · ') : undefined}>
        {pick && <CustomerSearch label={t('searchCustomer')} excludeIds={takenIds.filter((x) => x !== pick.customerId)} onPick={(c) => void setRow(pick, { customerId: c.id })} />}
      </Dialog>

      <Dialog
        open={confirm}
        onOpenChange={(o) => !busy && setConfirm(o)}
        title={t('confirmTitle')}
        description={t('confirmText', { count: toWrite.length, date: day(imp.openingDate) })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)} disabled={busy}>
              {t('back')}
            </Button>
            <Button loading={busy} onClick={commit}>
              {t('commit', { count: toWrite.length })}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-sm">
          <p>
            {t('confirmTotal')}: <BalanceText value={total} />
          </p>
          {count('unmatched') > 0 && <Alert tone="warning">{t('confirmUnmatched', { count: count('unmatched') })}</Alert>}
          <p className="text-muted">{t('confirmNote')}</p>
        </div>
      </Dialog>
    </div>
  );
}
