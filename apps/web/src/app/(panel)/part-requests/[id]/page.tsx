'use client';
import { calculateQuoteTotals, formatDecimalInput, type QuoteUnit } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Building2,
  Camera,
  Eye,
  FileText,
  Gavel,
  History,
  Info,
  ListChecks,
  MessageSquareText,
  PackageSearch,
  Plus,
  Send,
  Siren,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { FaultStatusBadge, RunStateBadge } from '@/components/faults/badges';
import { DecisionDialog, SimpleDialog } from '@/components/quotes/quote-dialogs';
import { QuoteLinesCard, QuoteTotals } from '@/components/quotes/quote-view';
import { StarButton } from '@/components/important';
import { BackLink } from '@/components/registry/back-link';
import { MaterialSearch } from '@/components/stock/material-search';
import { DeleteButton, DeletedBanner, type DeletedFields } from '@/components/delete-record';
import { LinkedRecordsBand } from '@/components/chain/linked-records';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  EmptyState,
  FactStrip,
  Skeleton,
} from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, useDate } from '@/lib/format';
import { PART_REQUEST_TONE, waitingText, type PartRequestDetail } from '@/lib/part-requests';
import {
  normDecimal,
  useQuoteFormat,
  type QuoteDetail,
  type QuoteTotalsView,
} from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import { useStockFormat } from '@/lib/stock';
import { MediaLink } from '@/components/ui/media-viewer';
import { thumbUrl } from '@/lib/thumb';
import { RecordHeader } from '@/components/ui/record-header';
import { QUOTE_STATUS_TONE } from '@/lib/status-tones';

type Line = {
  key: string;
  materialId: string | null;
  materialCode: string | null;
  name: string;
  quantity: string;
  unit: QuoteUnit;
  unitPrice: string;
  vatRate: string;
  /** Teknisyenin elle yazdığı (kayıtsız) parça: ofis karşılığını seçer veya fiyat yazar. */
  unregistered: boolean;
  /** Ofisin eklediği serbest kalem (ör. işçilik) */
  extra: boolean;
};

let seq = 0;
const key = () => `pr${++seq}`;

function initialLines(r: PartRequestDetail, locale: string): Line[] {
  const money = (v: string | number | null | undefined) => formatDecimalInput(v, locale, 2);
  const plain = (v: string | number | null | undefined) => formatDecimalInput(v, locale, 0);
  if (r.quote && r.quote.status === 'DRAFT')
    return r.quote.lines.map((l) => ({
      key: key(),
      materialId: l.materialId ?? null,
      materialCode: null,
      name: l.name,
      quantity: plain(l.quantity),
      unit: l.unit,
      unitPrice: money(l.unitPrice),
      vatRate: plain(l.vatRate),
      unregistered: !l.materialId && r.lines.some((x) => x.unregistered && x.name === l.name),
      extra: !l.materialId && !r.lines.some((x) => x.name === l.name),
    }));
  return (r.proposal ?? []).map((p) => ({
    key: key(),
    materialId: p.materialId,
    materialCode: null,
    name: p.name,
    quantity: plain(p.quantity),
    unit: p.unit,
    unitPrice: money(p.unitPrice),
    vatRate: plain(p.vatRate),
    unregistered: p.unregistered,
    extra: false,
  }));
}

/**
 * Talep ekranında teklif: kalemler talepten gelir, satış fiyatı ve KDV malzeme kartından hazırdır; ofis değiştirir,
 * kayıtsız parçanın karşılığını seçer, işçilik ekler ve tek düğmeyle gönderir. Toplamlar sunucuyla aynı fonksiyonla.
 */
function QuoteComposer({ r, onSent }: { r: PartRequestDetail; onSent: (d: PartRequestDetail) => void }) {
  const t = useTranslations('partRequests.detail');
  const tq = useTranslations('quotes.unit');
  const tu = useTranslations('stock.unit');
  const locale = useLocale();
  const can = useCan();
  const errorText = useErrorText();
  const [lines, setLines] = useState<Line[]>(() => initialLines(r, locale));
  const [busy, setBusy] = useState(false);
  const set = (k: string, p: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)));
  const unitText = (u: QuoteUnit) => (u === 'MONTH' || u === 'HOUR' || u === 'LUMP' ? tq(u) : tu(u));

  const bad = (l: Line) => {
    const q = normDecimal(l.quantity);
    const p = normDecimal(l.unitPrice);
    const v = normDecimal(l.vatRate);
    return (
      !q ||
      Number(q) <= 0 ||
      (l.unitPrice.trim() !== '' && p === null) ||
      v === null ||
      Number(v) > 100 ||
      (!l.materialId && (!l.name.trim() || !p || Number(p) <= 0))
    );
  };
  const invalid = lines.length === 0 || lines.some(bad);
  const unpriced = lines.some((l) => !l.materialId && !(Number(normDecimal(l.unitPrice) ?? 0) > 0));

  const totals = useMemo(() => {
    try {
      return calculateQuoteTotals({
        lines: lines.map((l) => ({
          quantity: normDecimal(l.quantity) ?? '0',
          unitPrice: normDecimal(l.unitPrice) ?? '0',
          discountType: null,
          discountValue: null,
          vatRate: normDecimal(l.vatRate) ?? '0',
          unitCost: null,
          laborCost: null,
        })),
        discountType: null,
        discountValue: null,
        withholdingTenths: 0,
        addVat: true,
      }) as unknown as QuoteTotalsView;
    } catch {
      return null;
    }
  }, [lines]);

  const send = async () => {
    setBusy(true);
    try {
      const body = {
        lines: lines.map((l) => ({
          materialId: l.materialId,
          ...(l.materialId ? {} : { name: l.name.trim(), unit: l.unit }),
          quantity: normDecimal(l.quantity)!,
          unitPrice: normDecimal(l.unitPrice) ?? undefined,
          vatRate: normDecimal(l.vatRate)!,
        })),
      };
      const d = await post<PartRequestDetail>(`/fault-part-requests/${r.id}/send`, body);
      if (d.sms.sms) toast.success(t('sentSms', { phone: d.sms.phone ?? '' }));
      else toast.warning(t('sentNoSms'));
      onSent(d);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader icon={<FileText />} title={t('quoteTitle')} description={t('quoteHint')} />
      <ul className="divide-y divide-line">
        {lines.map((l, i) => (
          <li key={l.key} className="flex flex-col gap-2.5 px-4 py-3 sm:px-5" data-testid="quote-line">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1">
                {l.materialId || !l.extra ? (
                  <span className="block font-medium">{l.name}</span>
                ) : (
                  <Input
                    aria-label={t('lineName', { n: i + 1 })}
                    value={l.name}
                    onChange={(e) => set(l.key, { name: e.target.value })}
                    placeholder={t('laborPlaceholder')}
                  />
                )}
                {l.unregistered && !l.materialId && (
                  <span className="text-xs text-warning">{t('unregistered')}</span>
                )}
                {l.materialCode && <span className="font-mono text-xs text-muted">{l.materialCode}</span>}
              </span>
              <Button
                variant="ghost"
                className="size-10 shrink-0 px-0"
                aria-label={t('removeLine', { name: l.name || String(i + 1) })}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
            {l.unregistered && !l.materialId && (
              <MaterialSearch
                label={t('pickMatch')}
                exclude={[]}
                allowRepeat
                onPick={(m, full) =>
                  set(l.key, {
                    materialId: m.id,
                    materialCode: m.code,
                    name: m.name,
                    unit: m.unit,
                    unitPrice:
                      full.salePrice !== null ? formatDecimalInput(full.salePrice, locale, 2) : l.unitPrice,
                    vatRate: full.vatRate !== null ? formatDecimalInput(full.vatRate, locale, 0) : l.vatRate,
                  })
                }
              />
            )}
            <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-2">
              <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                {t('quantity')} ({unitText(l.unit)})
                <Input
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(e) => set(l.key, { quantity: e.target.value })}
                  aria-invalid={!normDecimal(l.quantity) || undefined}
                  className="tabular-nums"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                {t('unitPrice')}
                <Input
                  inputMode="decimal"
                  value={l.unitPrice}
                  onChange={(e) => set(l.key, { unitPrice: e.target.value })}
                  aria-invalid={(!l.materialId && !(Number(normDecimal(l.unitPrice) ?? 0) > 0)) || undefined}
                  className="tabular-nums"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                {t('vat')}
                <Input
                  inputMode="decimal"
                  value={l.vatRate}
                  onChange={(e) => set(l.key, { vatRate: e.target.value })}
                  className="tabular-nums"
                />
              </label>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-3 border-t border-line p-4 sm:p-5">
        <Button
          variant="secondary"
          className="self-start"
          onClick={() =>
            setLines((ls) => [
              ...ls,
              {
                key: key(),
                materialId: null,
                materialCode: null,
                name: t('laborDefault'),
                quantity: '1',
                unit: 'LUMP',
                unitPrice: '',
                vatRate: ls[0]?.vatRate || '20',
                unregistered: false,
                extra: true,
              },
            ])
          }
        >
          <Plus className="size-4" aria-hidden />
          {t('addLabor')}
        </Button>
        {unpriced && <Alert tone="warning">{t('unpriced')}</Alert>}
        {totals && <QuoteTotals totals={totals} currency="TRY" />}
        {r.sms.sms ? (
          <Alert tone="brand">{t('smsTo', { phone: r.sms.phone ?? '' })}</Alert>
        ) : (
          <Alert tone="warning">{t('warning.NO_SMS_PHONE')}</Alert>
        )}
        {can('quote.send') ? (
          <Button size="lg" className="w-full" disabled={invalid} loading={busy} onClick={send}>
            <Send className="size-5" aria-hidden />
            {t('send')}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t('noSendPermission')}</p>
        )}
      </div>
    </Card>
  );
}

export default function PartRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('partRequests.detail');
  const ts = useTranslations('partRequests.status');
  const tst = useTranslations('quotes.status');
  const tw = useTranslations('faults.duration');
  const tf = useTranslations('faults');
  const me = useMe();
  const can = useCan();
  const d = useDate();
  const sf = useStockFormat();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [decisionOpen, setDecisionOpen] = useState(false);
  const q = useQuery({
    queryKey: ['part-requests', id],
    queryFn: () => api<PartRequestDetail>(`/fault-part-requests/${id}`),
    refetchInterval: 30_000,
  });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <EmptyState
        icon={<PackageSearch />}
        title={t('notFound')}
        action={
          <Link href="/part-requests" className="text-brand hover:underline">
            {t('back')}
          </Link>
        }
      />
    );
  const r = q.data as typeof q.data & DeletedFields;
  const deleted = Boolean(r.deletedAt);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['part-requests'] });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    // Menüdeki "Onaylar" sayısı hemen düşsün (denetim 24.12, web-kod-16).
    void qc.invalidateQueries({ queryKey: ['approval-inbox'] });
  };
  const mineClaim = r.claimedBy?.id === me.user.id;
  const photo = (fid: string) => `/api/v1/fault-part-requests/${r.id}/photos/${fid}`;

  const claim = async (force = false) => {
    try {
      await post(`/fault-part-requests/${r.id}/claim`, { force });
      toast.success(t('claimed'));
      refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PART_REQUEST_CLAIMED') {
        refresh();
        confirm({
          title: t('takeOver'),
          description: t('takeOverText', { name: r.claimedBy ? fullName(r.claimedBy) : '' }),
          confirmLabel: t('takeOver'),
          run: () => claim(true),
        });
      } else toast.error(errorText(e));
    }
  };

  const awaiting = r.status === 'AWAITING_PRICE' && !deleted;
  const quote = r.quote;
  const canDecide =
    !!quote && (quote.status === 'SENT' || quote.status === 'EXPIRED') && can('quote.record_decision') && !deleted;
  const cancellable =
    (r.status === 'AWAITING_PRICE' || r.status === 'QUOTED' || r.status === 'APPROVED') &&
    can('quote.create') &&
    !deleted;

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <RecordHeader
        back={<BackLink href="/part-requests">{t('back')}</BackLink>}
        icon={<PackageSearch />}
        tone={awaiting ? 'danger' : 'brand'}
        title={
          <>
            {r.building.name} – {r.elevator.name}
            {!deleted && <StarButton kind="part_request" id={r.id} status={r.status} />}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {awaiting && !mineClaim && (
              <Button
                variant={r.claimedBy ? 'secondary' : 'primary'}
                onClick={() =>
                  r.claimedBy
                    ? confirm({
                        title: t('takeOver'),
                        description: t('takeOverText', { name: fullName(r.claimedBy) }),
                        confirmLabel: t('takeOver'),
                        run: () => claim(true),
                      })
                    : claim()
                }
              >
                <Eye className="size-4" aria-hidden />
                {r.claimedBy ? t('takeOver') : t('claim')}
              </Button>
            )}
            {cancellable && (
              <Button variant="secondary" onClick={() => setCancelOpen(true)}>
                <Ban className="size-4" aria-hidden />
                {t('cancel')}
              </Button>
            )}
            {!deleted && r.status !== 'INSTALLED' && can('quote.create') && <DeleteButton path={`/fault-part-requests/${r.id}`} listHref="/part-requests" />}
          </div>
        }
      >
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <span>{t('subtitle')}</span>·
          <Link href={`/faults/${r.fault.id}`} className="font-mono text-brand hover:underline">
            {r.fault.number}
          </Link>
          ·<span>{r.customer.name}</span>
        </p>
      </RecordHeader>
      <DeletedBanner record={r} path={`/fault-part-requests/${r.id}`} canRestore={can('quote.create')} />
      <LinkedRecordsBand type="part_request" id={r.id} listHref="/part-requests" />

      <FactStrip
        items={[
          {
            label: t('strip.status'),
            value: <Badge tone={PART_REQUEST_TONE[r.status]}>{ts(r.status)}</Badge>,
          },
          { label: t('strip.technician'), value: fullName(r.requestedBy) },
          {
            label: t('strip.waiting'),
            value: awaiting ? waitingText(r.minutesWaiting, (k, v) => tw(k, v)) : d.dateTime(r.requestedAt),
          },
          {
            label: t('strip.claimed'),
            value: r.claimedBy ? (
              mineClaim ? (
                t('claimedByMe')
              ) : (
                fullName(r.claimedBy)
              )
            ) : (
              <span className="text-muted">{t('nobody')}</span>
            ),
          },
        ]}
      />

      {/* Ar-Ge tur 11: garantideki asansör — yalnız uyarı (teklif ve borç engellenmez) */}
      {r.warnings.includes('IN_WARRANTY') && (
        <Alert tone="warning">
          <span data-testid="part-request-warranty">{t('warning.IN_WARRANTY')}</span>
        </Alert>
      )}
      {/* Denetim 24.12.2026 (urun-19): istenen parça bu asansörde garanti içinde — tedarikçiden ücretsiz istenebilir. */}
      {(r.partWarranties?.length ?? 0) > 0 && (
        <Alert tone="warning">
          <div data-testid="part-request-part-warranty">
            <p className="font-medium">{t('warning.PART_IN_WARRANTY')}</p>
            <ul className="mt-1 list-disc ps-5">
              {r.partWarranties!.map((w) => (
                <li key={w.materialId} className="break-words">
                  {t('partWarrantyRow', { name: w.name, usedOn: d.date(w.usedOn), until: d.date(w.warrantyUntil) })}
                </li>
              ))}
            </ul>
          </div>
        </Alert>
      )}
      {r.warnings.includes('LATE_REQUEST') && <Alert tone="warning">{t('warning.LATE_REQUEST')}</Alert>}
      {r.warnings.includes('NOT_IN_VEHICLE') && (
        <Alert tone="warning">
          <span className="flex flex-wrap items-center gap-x-2">
            {t('warning.NOT_IN_VEHICLE')}
            {can('stock.move') && (
              <Link href="/stock/movements/new" className="font-medium underline">
                {t('transfer')}
              </Link>
            )}
          </span>
        </Alert>
      )}
      {r.status === 'CANCELLED' || r.status === 'WITHDRAWN' ? (
        <Alert tone="warning">
          {t(r.status === 'CANCELLED' ? 'cancelledText' : 'withdrawnText', { reason: r.cancelReason === 'FAULT_CANCELLED' || r.cancelReason === 'FAULT_OFFICE_RESOLVED' ? t(`cancelReasons.${r.cancelReason}`) : r.cancelReason || '—' })}
        </Alert>
      ) : null}

      <div className="@container">
      <div className="grid gap-6 lg:@3xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader
              icon={<ListChecks />}
              title={t('requestTitle')}
              description={t('requestedBy', {
                name: fullName(r.requestedBy),
                time: d.dateTime(r.requestedAt),
              })}
            />
            <ul className="divide-y divide-line">
              {r.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{l.name}</span>
                    {l.material ? (
                      <span className="font-mono text-xs text-muted">{l.material.code}</span>
                    ) : (
                      <span className="text-xs text-warning">{t('unregistered')}</span>
                    )}
                  </span>
                  <span className="text-sm font-medium tabular-nums">{sf.qtyUnit(l.quantity, l.unit)}</span>
                  {l.vehicleQuantity !== null && (
                    <Badge tone={l.vehicleQuantity >= l.quantity ? 'success' : 'warning'}>
                      {l.vehicleQuantity > 0
                        ? t('inVehicle', { qty: sf.qty(l.vehicleQuantity) })
                        : t('notInVehicle')}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
            {(r.note || r.photoFileIds.length > 0) && (
              <div className="flex flex-col gap-3 border-t border-line p-5">
                {r.note && (
                  <p className="flex gap-2 text-sm">
                    <MessageSquareText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                    <span className="whitespace-pre-wrap">{r.note}</span>
                  </p>
                )}
                {r.photoFileIds.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {r.photoFileIds.map((fid, i) => (
                      <MediaLink key={fid} items={r.photoFileIds.map((x, k) => ({ url: photo(x), label: t('photo', { n: k + 1 }) }))} index={i} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img loading="lazy" decoding="async"
                          src={thumbUrl(photo(fid))}
                          alt={t('photo', { n: i + 1 })}
                          className="aspect-square w-full rounded-lg border border-line object-cover"
                        />
                        <Camera
                          className="absolute end-1.5 bottom-1.5 size-4 text-white drop-shadow"
                          aria-hidden
                        />
                      </MediaLink>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
          <Card>
            <CardHeader icon={<Info />} title={t('faultTitle')} />
            <dl className="grid gap-3 p-5 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-muted">{t('description')}</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  {r.fault.trapped && (
                    <Badge tone="danger">
                      <Siren className="size-3.5" aria-hidden />
                      {tf('flag.trapped')}
                    </Badge>
                  )}
                  {r.fault.description || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('faultStatus')}</dt>
                <dd className="mt-0.5">
                  <FaultStatusBadge status={r.fault.status} />
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('elevatorState')}</dt>
                <dd className="mt-0.5">
                  <RunStateBadge state={r.elevator.runState} />
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('elevator')}</dt>
                <dd>
                  <Link href={`/elevators/${r.elevator.id}`} className="font-mono text-brand hover:underline">
                    {r.elevator.code}
                  </Link>{' '}
                  {r.elevator.name}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('building')}</dt>
                <dd>
                  <Link
                    href={`/buildings/${r.building.id}`}
                    className="inline-flex items-center gap-1 text-brand hover:underline"
                  >
                    <Building2 className="size-3.5" aria-hidden />
                    {r.building.name}
                  </Link>
                  {r.building.region ? ` · ${r.building.region}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t('manager')}</dt>
                <dd>{r.building.managerName || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted">{t('vehicle')}</dt>
                <dd>{r.vehicleDepot ? r.vehicleDepot.name : t('noVehicle')}</dd>
              </div>
            </dl>
          </Card>
          <Card>
            <CardHeader icon={<History />} title={t('recentTitle')} />
            {r.recentFaults.length === 0 ? (
              <p className="px-5 py-4 text-sm text-muted">{t('recentEmpty')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {r.recentFaults.map((x) => (
                  <li key={x.id}>
                    <Link
                      href={`/faults/${x.id}`}
                      className="flex items-center gap-3 px-5 py-3 hover:bg-canvas"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-mono">{x.number}</span>
                          <FaultStatusBadge status={x.status} />
                          {x.trapped && (
                            <Siren className="size-3.5 text-danger" aria-label={tf('flag.trapped')} />
                          )}
                          {x.cause && (
                            <span className="text-xs text-muted">{tf(`cause.${x.cause as 'ORDINARY'}`)}</span>
                          )}
                        </span>
                        <span className="block truncate text-sm text-muted">
                          {d.date(x.createdAt)} · {x.description || '—'}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {awaiting && (!quote || quote.status === 'DRAFT') ? (
            <QuoteComposer
              key={r.version}
              r={r}
              onSent={(x) => {
                qc.setQueryData(['part-requests', id], x);
                refresh();
              }}
            />
          ) : quote ? (
            <>
              <Card>
                <CardHeader
                  icon={<FileText />}
                  title={t('quoteSent')}
                  actions={
                    <Link
                      href={`/quotes/${quote.id}`}
                      className="tap-44 text-sm font-medium text-brand hover:underline"
                    >
                      {quote.displayNumber}
                    </Link>
                  }
                />
                <div className="flex flex-col gap-3 p-5">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone={QUOTE_STATUS_TONE[quote.status]}>{tst(quote.status)}</Badge>
                    {quote.sentAt && (
                      <span className="text-muted">{t('sentAt', { time: d.dateTime(quote.sentAt) })}</span>
                    )}
                  </p>
                  <QuoteTotals totals={quote.totals} currency={quote.currency} addVat={quote.addVat} />
                  {r.status === 'QUOTED' && !r.sms.sms && (
                    <Alert tone="warning">{t('warning.NO_SMS_PHONE')}</Alert>
                  )}
                  {canDecide && (
                    <Button size="touch" className="w-full text-base" onClick={() => setDecisionOpen(true)}>
                      <Gavel className="size-4" aria-hidden />
                      {t('recordDecision')}
                    </Button>
                  )}
                  {quote.decision && (
                    <p className="text-sm text-muted">
                      {t('decided', { time: d.dateTime(quote.decision.decidedAt) })}
                      {quote.decision.byName ? ` · ${quote.decision.byName}` : ''}
                    </p>
                  )}
                </div>
              </Card>
              <QuoteLinesCard lines={quote.lines} currency={quote.currency} />
            </>
          ) : (
            <Card className="p-5">
              <p className="flex items-center gap-2 text-sm text-muted">
                <TriangleAlert className="size-4" aria-hidden />
                {t('noQuote')}
              </p>
            </Card>
          )}
        </div>
      </div>
      </div>

      {quote && canDecide && (
        <DecisionDialog
          quote={quote}
          open={decisionOpen}
          onOpenChange={setDecisionOpen}
          onDone={(qd: QuoteDetail) => {
            toast.success(t('decisionSaved', { status: tst(qd.status) }));
            refresh();
          }}
        />
      )}
      <SimpleDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t('cancel')}
        description={t('cancelText')}
        label={t('cancelReason')}
        kind="reason"
        confirmLabel={t('cancel')}
        danger
        onSubmit={async (reason) => {
          await post(`/fault-part-requests/${r.id}/cancel`, { reason });
          toast.success(t('cancelled'));
          refresh();
        }}
      />
    </div>
  );
}
