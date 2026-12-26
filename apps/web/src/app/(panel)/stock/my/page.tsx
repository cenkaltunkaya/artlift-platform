'use client';
import { searchKey } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Package, Search, Send, Truck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Qty } from '@/components/stock/badges';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { toast } from 'sonner';
import { useErrorText } from '@/lib/errors';
import { Alert, Badge, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { submitAction } from '@/lib/field-actions';
import { useDate } from '@/lib/format';
import { useStockFormat, type MyStock } from '@/lib/stock';
import { useSearchInUrl } from '@/lib/url-filters';

/** Teknisyen: kendi aracındaki stok (salt okunur, telefonda tek elle). */
export default function MyStockPage() {
  const t = useTranslations('stock.my');
  const tc = useTranslations('common');
  const [q, setQ] = useSearchInUrl();
  const f = useStockFormat();
  const d = useDate();
  const my = useQuery({ queryKey: ['stock-my'], queryFn: () => api<MyStock>('/stock/my') });
  const words = searchKey(q).split(' ').filter(Boolean);
  // Araç donanım listesindeki eksikler (ofis hazırlar; teknisyen yalnız görür).
  const missing = (my.data?.items ?? []).filter((i) => (i.missing ?? 0) > 0).length;
  const items = (my.data?.items ?? []).filter((i) => words.every((w) => searchKey(`${i.material.code} ${i.material.name} ${i.material.brand ?? ''}`).includes(w)));

  return (
    <div>
      <PageHeader
        icon={<Truck />}
        title={t('title')}
        description={my.data?.depot ? [my.data.depot.name, my.data.depot.plate].filter(Boolean).join(' · ') : undefined}
      />
      {my.isLoading ? (
        <Skeleton className="h-64" />
      ) : my.error ? (
        <EmptyState title={tc('loadFailed')} />
      ) : !my.data?.depot ? (
        <Card>
          <EmptyState icon={<Truck className="size-8" />} title={t('noDepot')} description={t('noDepotHint')} />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
        {missing > 0 && (
          <Alert tone="warning">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>{t('missingAlert', { count: missing })}</span>
              <RestockRequest count={missing} />
            </div>
          </Alert>
        )}
        {/* Denetim 24.12.2026 (urun-25): teknisyen isteğinin akıbetini görür. */}
        {my.data.restockRequest && (
          <p className="text-sm text-muted" data-testid="restock-status">
            {my.data.restockRequest.open
              ? t('requestOpen', { date: d.dateTime(my.data.restockRequest.requestedAt), remaining: my.data.restockRequest.remaining })
              : t('requestDone', { date: d.dateTime(my.data.restockRequest.requestedAt) })}
          </p>
        )}
        <Card>
          {my.data.items.length > 6 && (
            <ListBar className="border-b border-line p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-12 ps-9" type="search" />
              </div>
            </ListBar>
          )}
          {items.length === 0 ? (
            <EmptyState icon={<Package className="size-8" />} title={q ? t('emptySearch') : t('empty')} />
          ) : (
            <ul className="divide-y divide-line">
              {items.map((i) => (
                <li key={i.material.id} className="flex min-h-16 items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{i.material.name}</span>
                    <span className="block truncate text-sm text-muted">{[i.material.code, i.material.brand].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <Qty value={i.quantity} unit={i.material.unit} className="text-lg font-semibold" />
                    {(i.missing ?? 0) > 0 && <Badge tone="warning">{t('missing', { qty: f.qtyUnit(i.missing, i.material.unit) })}</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        </div>
      )}
    </div>
  );
}

/** "Eksikleri ofisten iste": stok sorumlularına bildirim (isteğe bağlı not). */
function RestockRequest({ count }: { count: number }) {
  const t = useTranslations('stock.my');
  const tc = useTranslations('common');
  const to = useTranslations('offline');
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      // Çekim yoksa talep telefonda bekler (tekil kimlikle), internet gelince depoya ulaşır.
      const r = await submitAction({ kind: 'restock', path: '/stock/my/restock-request', body: { note: note.trim() || null }, label: note.trim() });
      toast[r.queued ? 'warning' : 'success'](r.queued ? to('queued') : t('sent'));
      setOpen(false);
      setNote('');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="secondary" size="touch" className="shrink-0" onClick={() => setOpen(true)}>
        <Send className="size-4" aria-hidden />
        {t('request')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        icon={<Send />}
        title={t('requestTitle')}
        description={t('requestText', { count })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={send}>
              {t('send')}
            </Button>
          </>
        }
      >
        <Field label={t('noteLabel')}>
          {(id, d) => <Textarea id={id} aria-describedby={d} rows={2} value={note} placeholder={t('notePlaceholder')} onChange={(e) => setNote(e.target.value)} maxLength={300} />}
        </Field>
      </Dialog>
    </>
  );
}
