'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, FileUp, History, Hash, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { InvoiceStatusBadge, ReasonDialog, useMoney } from '@/components/account/parts';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { fetchPage, lastMonthRange, type Entry, type ExportBatch, type ToInvoice } from '@/lib/account';
import { useSearchParams } from 'next/navigation';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { todayIso, useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { MonthEndTabs } from '@/components/section-tabs';

type Tab = 'toInvoice' | 'history' | 'numbers';
type InvoiceResult = { ok: number; rows: { ref: string; invoiceNo: string; result: 'OK' | 'NOT_FOUND' | 'NOT_EXPORTED' }[] };

function ToInvoiceTab({ onExported }: { onExported: () => void }) {
  const t = useTranslations('account.invoicing');
  const ta = useTranslations('account');
  const can = useCan();
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  // Ar-Ge 19.12.2026: sayfa geçen ayla açılıp boş görünüyordu, cari kartı ise satır var diyordu. Varsayılan "tüm
  // bekleyenler": sunucu bekleyen en eski satırdan bugüne aralığı döner, aktarım o aralıkla yapılır.
  const params = useSearchParams();
  const only = params.get('customer');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const qs = [range ? `from=${range.from}&to=${range.to}` : '', only ? `customerIds=${only}` : ''].filter(Boolean).join('&');
  const q = useQuery({ queryKey: ['account', 'to-invoice', range?.from ?? '', range?.to ?? '', only ?? ''], queryFn: () => api<ToInvoice>(`/account/to-invoice${qs ? `?${qs}` : ''}`) });
  const from = range?.from ?? q.data?.from ?? '';
  const to = range?.to ?? q.data?.to ?? '';
  const setFrom = (v: string) => setRange({ from: v, to });
  const setTo = (v: string) => setRange({ from, to: v });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ExportBatch | null>(null);
  const groups = q.data?.customers ?? [];
  const chosen = groups.filter((g) => !off.includes(g.customer.id));
  const missing = (q.data?.warnings ?? []).filter((w) => !off.includes(w.customer.id));

  const create = async () => {
    setBusy(true);
    try {
      const b = await post<ExportBatch>('/account/exports', { from, to, customerIds: chosen.map((g) => g.customer.id) });
      setDone(b);
      toast.success(t('exported', { number: b.number }));
      void qc.invalidateQueries({ queryKey: ['account'] });
      onExported();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <Field label={t('from')}>{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label={t('to')}>{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <div className="flex flex-wrap gap-2">
            <Button variant={range ? 'secondary' : 'primary'} size="sm" onClick={() => setRange(null)}>
              {t('allPending')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setRange(lastMonthRange(todayIso()))}>
              {t('lastMonth')}
            </Button>
          </div>
          <p className="text-sm text-muted sm:ms-auto">{q.data ? t('summary', { customers: chosen.length, rows: chosen.reduce((n, g) => n + g.entries.length, 0) }) : ''}</p>
        </div>
      </Card>
      {only && (
        <Alert tone="brand">
          {t('onlyCustomer', { name: q.data?.customers[0]?.customer.name ?? '' })}{' '}
          <Link href="/account/invoicing" className="font-medium underline">
            {t('showAll')}
          </Link>
        </Alert>
      )}
      {done && (
        <Alert tone="success">
          <span className="flex flex-wrap items-center gap-3">
            <span className="flex-1">{t('exportedText', { number: done.number, rows: done.entryCount, payments: done.paymentCount })}</span>
            <a href={`/api/v1/account/exports/${done.id}/file`} className="inline-flex items-center gap-1.5 font-medium underline">
              <FileDown className="size-4" aria-hidden />
              {t('download')}
            </a>
          </span>
        </Alert>
      )}
      {missing.length > 0 && (
        <Alert tone="warning">
          <p className="font-medium">{t('missingCode')}</p>
          <ul className="mt-1 flex flex-wrap gap-x-3">
            {missing.map((w) => (
              <li key={w.customer.id}>
                <Link href={`/customers/${w.customer.id}`} className="underline">
                  {w.customer.name}
                </Link>
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState icon={<FileSpreadsheet />} title={t('empty')} />
        </Card>
      ) : (
        groups.map((g) => (
          <Card key={g.customer.id} className={cn(off.includes(g.customer.id) && 'opacity-60')}>
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
              <Checkbox
                aria-label={t('include', { name: g.customer.name })}
                checked={!off.includes(g.customer.id)}
                onChange={() => setOff((o) => (o.includes(g.customer.id) ? o.filter((x) => x !== g.customer.id) : [...o, g.customer.id]))}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{g.customer.name}</span>{' '}
                {g.customer.code ? <span className="font-mono text-xs text-muted">{g.customer.code}</span> : <Badge tone="warning">{t('noCode')}</Badge>}
              </span>
              <span className="font-semibold tabular-nums">{money(g.total)}</span>
            </div>
            <ul className="divide-y divide-line">
              {g.entries.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                  <span className="w-24 shrink-0 tabular-nums text-muted">{day(e.entryDate)}</span>
                  <span className="min-w-0 flex-1 truncate">{e.description}</span>
                  <span className="hidden font-mono text-xs text-muted sm:inline">{e.number}</span>
                  <span className="tabular-nums">{e.direction === 'CREDIT' ? `−${money(e.totalAmount)}` : money(e.totalAmount)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
      {can('account.export') && groups.length > 0 && (
        <div className="sticky bottom-(--tabbar-h) z-10 flex justify-end rounded-xl border border-line bg-surface/95 p-3 backdrop-blur">
          <Button loading={busy} disabled={!chosen.length} onClick={create}>
            <FileSpreadsheet className="size-4" aria-hidden />
            {t('create')}
          </Button>
        </div>
      )}
      <p className="text-[0.8125rem] text-muted">{ta('invoicing.formatNote')}</p>
    </div>
  );
}

function HistoryTab() {
  const t = useTranslations('account.invoicing');
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const d = useDate();
  const [revert, setRevert] = useState<ExportBatch | null>(null);
  const q = useQuery({ queryKey: ['account', 'exports'], queryFn: () => api<ExportBatch[]>('/account/exports') });
  if (q.isLoading) return <Skeleton className="h-40" />;
  return (
    <Card>
      {!q.data?.length ? (
        <EmptyState icon={<History />} title={t('noHistory')} />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((b) => (
            <li key={b.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{b.number}</span>
                  {b.revertedAt && <Badge tone="danger">{t('reverted')}</Badge>}
                  {!!b.warnings?.length && <Badge tone="warning">{t('warnings', { count: b.warnings.length })}</Badge>}
                </span>
                <span className="block text-[0.8125rem] text-muted">
                  {t('batchLine', { from: day(b.from), to: day(b.to), rows: b.entryCount, payments: b.paymentCount, customers: b.customerCount })} · {d.dateTime(b.createdAt)}
                </span>
                {b.revertReason && <span className="block text-[0.8125rem] text-muted">{b.revertReason}</span>}
              </span>
              <span className="font-semibold tabular-nums">{money(b.total)}</span>
              <span className="flex gap-2">
                {b.hasFile && (
                  <a href={`/api/v1/account/exports/${b.id}/file`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.8125rem] font-medium hover:bg-canvas">
                    <FileDown className="size-4" aria-hidden />
                    {t('download')}
                  </a>
                )}
                {!b.revertedAt && (
                  <Button size="sm" variant="ghost" onClick={() => setRevert(b)}>
                    <RotateCcw className="size-4" aria-hidden />
                    {t('revert')}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ReasonDialog
        open={!!revert}
        onOpenChange={(o) => !o && setRevert(null)}
        title={t('revertTitle', { number: revert?.number ?? '' })}
        description={t('revertText')}
        confirmLabel={t('revert')}
        onSubmit={async (reason) => {
          await post(`/account/exports/${revert!.id}/revert`, { reason });
          toast.success(t('revertDone'));
          void qc.invalidateQueries({ queryKey: ['account'] });
        }}
      />
    </Card>
  );
}

function NumbersTab() {
  const t = useTranslations('account.invoicing');
  const qc = useQueryClient();
  const money = useMoney();
  const day = useDay();
  const errorText = useErrorText();
  const exported = useQuery({ queryKey: ['account', 'entries', 'EXPORTED'], queryFn: () => fetchPage<Entry>('/account/entries?invoiceStatus=EXPORTED&limit=200') });
  const [nos, setNos] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [result, setResult] = useState<InvoiceResult | null>(null);
  const saveOne = async (e: Entry) => {
    setBusy(e.id);
    try {
      await post(`/account/entries/${e.id}/invoice-no`, { invoiceNo: nos[e.id] });
      toast.success(t('numberSaved'));
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const savePaste = async () => {
    const rows = paste
      .split(/\r?\n/)
      .map((l) => l.split(/[;,\t]/).map((x) => x.trim()))
      .filter((p) => p.length >= 2 && p[0] && p[1])
      .map(([ref, invoiceNo]) => ({ ref: ref!, invoiceNo: invoiceNo! }));
    if (!rows.length) return toast.error(t('pasteEmpty'));
    setBusy('paste');
    try {
      setResult(await post<InvoiceResult>('/account/invoice-numbers', { rows }));
      setPaste('');
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const uploadFile = async (f: File) => {
    setBusy('file');
    try {
      const fd = new FormData();
      fd.append('file', f);
      setResult(await api<InvoiceResult>('/account/invoice-numbers/file', { method: 'POST', form: fd }));
      void qc.invalidateQueries({ queryKey: ['account'] });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const items = exported.data?.items ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader icon={<FileUp />} title={t('bulkTitle')} description={t('bulkText')} />
        <div className="flex flex-col gap-3 p-5">
          <Field label={t('pasteLabel')} hint={t('pasteHint')}>
            {(id, dd) => <Textarea id={id} aria-describedby={dd} rows={4} dir="ltr" className="font-mono text-sm" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="CH-2027-0001;GIB2027000000123" />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy === 'paste'} onClick={savePaste} disabled={!paste.trim()}>
              {t('pasteSave')}
            </Button>
            <label className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-line px-4 text-sm font-medium hover:bg-canvas', busy === 'file' && 'opacity-60')}>
              <FileUp className="size-4" aria-hidden />
              {t('uploadList')}
              <input type="file" accept=".xlsx,.csv" className="sr-only" onChange={(e) => e.target.files?.[0] && void uploadFile(e.target.files[0])} />
            </label>
          </div>
          {result && (
            <Alert tone={result.ok === result.rows.length ? 'success' : 'warning'}>
              <p>{t('bulkResult', { ok: result.ok, total: result.rows.length })}</p>
              <ul className="mt-1 text-[0.8125rem]">
                {result.rows
                  .filter((r) => r.result !== 'OK')
                  .map((r) => (
                    <li key={r.ref}>
                      {r.ref}: {t(`bulkError.${r.result as 'NOT_FOUND'}`)}
                    </li>
                  ))}
              </ul>
            </Alert>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader icon={<Hash />} title={t('singleTitle')} description={t('singleText')} />
        {exported.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : items.length === 0 ? (
          <EmptyState title={t('noExported')} />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((e) => (
              <li key={e.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs text-muted">{e.number}</span>
                    <span className="font-medium">{e.customer?.name}</span>
                    <InvoiceStatusBadge status={e.invoiceStatus} />
                  </span>
                  <span className="block truncate text-[0.8125rem] text-muted">
                    {day(e.entryDate)} · {e.description} · {money(e.totalAmount)}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Input aria-label={t('invoiceNoFor', { number: e.number })} placeholder={t('invoiceNo')} value={nos[e.id] ?? ''} onChange={(ev) => setNos({ ...nos, [e.id]: ev.target.value })} className="w-44" />
                  <Button loading={busy === e.id} disabled={!nos[e.id]?.trim()} onClick={() => saveOne(e)}>
                    {t('saveNumber')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Faturalanacaklar ve BAYT aktarımı: dönem/cari seçimi, aktarım dosyası, aktarım geçmişi, fatura numaraları. */
export default function InvoicingPage() {
  const t = useTranslations('account.invoicing');
  const can = useCan();
  const [tab, setTab] = useState<Tab>('toInvoice');
  const tabs: Tab[] = can('account.export') ? ['toInvoice', 'history', 'numbers'] : ['toInvoice'];
  return (
    <div className="flex flex-col gap-4">
      <MonthEndTabs />
      <PageHeader icon={<FileSpreadsheet />} title={t('title')} description={t('description')} />
      {tabs.length > 1 && (
        <div role="tablist" className="flex gap-1 overflow-x-auto rounded-lg bg-canvas p-1">
          {tabs.map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-10 flex-1 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap', tab === k ? 'bg-surface shadow-sm' : 'text-muted')}>
              {t(`tab.${k}`)}
            </button>
          ))}
        </div>
      )}
      {tab === 'toInvoice' && (
        <Suspense>
          <ToInvoiceTab onExported={() => undefined} />
        </Suspense>
      )}
      {tab === 'history' && <HistoryTab />}
      {tab === 'numbers' && <NumbersTab />}
    </div>
  );
}
