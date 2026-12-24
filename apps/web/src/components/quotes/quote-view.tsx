'use client';
import { ListOrdered, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, CardHeader } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { useQuoteFormat, type QuoteLine, type QuoteTotalsView } from '@/lib/quotes';

/** Kalem indirimi metni: "%10" veya "50,00 ₺". */
function useDiscountText() {
  const f = useQuoteFormat();
  return (type: 'PERCENT' | 'AMOUNT' | null, value: string | null, currency: string) =>
    !type || !value || Number(value) === 0 ? null : type === 'PERCENT' ? f.percent(value) : f.money(value, currency);
}

/**
 * Teklif kalemleri (salt okunur). Maliyet alanları yalnızca yanıtta varsa ve `withCost` ise gösterilir;
 * müşteri (portal) görünümünde bu alanlar zaten gelmez.
 */
export function QuoteLinesCard({ lines, currency, withCost }: { lines: QuoteLine[]; currency: string; withCost?: boolean }) {
  const t = useTranslations('quotes.view');
  const f = useQuoteFormat();
  const disc = useDiscountText();
  return (
    <Card>
      <CardHeader icon={<ListOrdered />} title={t('lines', { count: lines.length })} />
      {lines.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted">{t('noLines')}</p>
      ) : (
        <>
          <table className="hidden w-full text-sm md:table">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-4 py-2.5 text-start font-medium">{t('col.name')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.quantity')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.unitPrice')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.discount')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.vat')}</th>
                <th className="px-4 py-2.5 text-end font-medium">{t('col.net')}</th>
                {withCost && <th className="px-4 py-2.5 text-end font-medium">{t('col.profit')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3">
                    <span className="font-medium">{l.name}</span>
                    {l.elevator && <span className="ms-2 font-mono text-xs text-muted">{l.elevator.code}</span>}
                    {l.description && <span className="block text-[0.8125rem] whitespace-pre-wrap text-muted">{l.description}</span>}
                  </td>
                  <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums">
                    {f.qty(l.quantity)} {f.unit(l.unit)}
                  </td>
                  <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums">{f.money(l.unitPrice, currency)}</td>
                  <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums text-muted">{disc(l.discountType, l.discountValue, currency) ?? '—'}</td>
                  <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums text-muted">{f.percent(l.vatRate)}</td>
                  <td className="px-4 py-3 text-end font-medium whitespace-nowrap tabular-nums">{f.money(l.amount, currency)}</td>
                  {withCost && <td className="px-4 py-3 text-end whitespace-nowrap tabular-nums text-muted">{l.profit ? f.money(l.profit, currency) : '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {lines.map((l) => {
              const d = disc(l.discountType, l.discountValue, currency);
              return (
                <li key={l.id} className="flex items-start gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{l.name}</span>
                    {l.description && <span className="block text-[0.8125rem] whitespace-pre-wrap text-muted">{l.description}</span>}
                    <span className="block text-[0.8125rem] text-muted tabular-nums">
                      {f.qty(l.quantity)} {f.unit(l.unit)} × {f.money(l.unitPrice, currency)}
                      {d ? ` · ${t('discountShort', { value: d })}` : ''} · {t('vatShort', { rate: f.percent(l.vatRate) })}
                    </span>
                    {withCost && l.profit && <span className="block text-[0.8125rem] text-muted">{t('profitShort', { value: f.money(l.profit, currency) })}</span>}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{f.money(l.amount, currency)}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Toplamlar: ara toplam, genel indirim, KDV matrahı, KDV dökümü, tevkifat, genel toplam; maliyet yetkilisine iç bilgi kutusu. */
/** `portal`: müşteri ekranında "KDV matrahı" yerine "Ara toplam" yazar (ekran-portal-18). */
export function QuoteTotals({ totals, currency, addVat = true, withCost, className, portal = false }: { totals: QuoteTotalsView; currency: string; addVat?: boolean; withCost?: boolean; className?: string; portal?: boolean }) {
  const t = useTranslations('quotes.totals');
  const f = useQuoteFormat();
  const row = (label: string, value: string, strong?: boolean, negative?: boolean) => (
    <div className={cn('flex items-baseline justify-between gap-4', strong && 'text-base font-semibold')}>
      <dt className={strong ? '' : 'text-muted'}>{label}</dt>
      <dd className="tabular-nums">
        {negative ? '−' : ''}
        {f.money(value, currency)}
      </dd>
    </div>
  );
  // Satır tutarları kalem indirimi düşülmüş, genel indirim öncesi tutardır; toplamları ara toplamı verir.
  const hasGeneral = Number(totals.generalDiscount) > 0;
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <dl className="flex flex-col gap-1.5 text-sm">
        {hasGeneral && row(t('subtotal'), totals.subtotal)}
        {hasGeneral && row(t('generalDiscount'), totals.generalDiscount, false, true)}
        {row(portal ? t(hasGeneral ? 'netPortalAfterDiscount' : 'netPortal') : t('net'), totals.net)}
        {addVat &&
          totals.vatBreakdown.map((b) => (
            <div key={b.rate}>{row(t('vatRate', { rate: b.rate }), b.vat)}</div>
          ))}
        {!addVat && <p className="text-[0.8125rem] text-muted">{t('noVat')}</p>}
        {totals.withholdingTenths > 0 && row(t('withholding', { tenths: totals.withholdingTenths }), totals.withholding, false, true)}
        <div className="my-1 border-t border-line" />
        {row(t('grandTotal'), totals.grandTotal, true)}
      </dl>
      {withCost && (totals.cost || totals.profit) && (
        <div className="rounded-lg border border-dashed border-warning/50 bg-warning-soft/40 p-3 text-sm">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-warning">
            <Lock className="size-3.5" aria-hidden />
            {t('internal')}
          </p>
          <dl className="flex flex-col gap-1">
            {row(t('cost'), totals.cost ?? '0')}
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted">{t('profit')}</dt>
              <dd className={cn('font-medium tabular-nums', Number(totals.profit ?? 0) < 0 && 'text-danger')}>
                {f.money(totals.profit ?? '0', currency)}
                {totals.profitRate && <span className="ms-1.5 text-muted">({f.percent(totals.profitRate)})</span>}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

/**
 * Ar-Ge tur 7: gönderim ve karar pencerelerinde teklifin numarası/carisi ve sunucunun hesapladığı genel toplamı
 * (para birimiyle) gösterir; yanlış teklif gitmesin. Tevkifat varsa KDV dahil toplam da yazar. İç maliyet yoktur.
 */
export function QuoteAmountBox({ quote, label }: { quote: { currency: string; addVat: boolean; totals: Pick<QuoteTotalsView, 'grandTotal' | 'totalWithVat' | 'withholdingTenths'> }; label: string }) {
  const t = useTranslations('quotes.totals');
  const f = useQuoteFormat();
  const { totals, currency } = quote;
  return (
    <div className="rounded-lg border border-line bg-canvas p-3 text-sm" data-testid="quote-amount">
      <p className="truncate text-muted">{label}</p>
      <div className="mt-1 flex items-baseline justify-between gap-4">
        <span className="font-medium">{t('grandTotal')}</span>
        <span className="text-lg font-semibold tabular-nums">{f.money(totals.grandTotal, currency)}</span>
      </div>
      {totals.withholdingTenths > 0 && (
        <p className="flex justify-between gap-4 text-[0.8125rem] text-muted">
          <span>{t('withVatShort')}</span>
          <span className="tabular-nums">{f.money(totals.totalWithVat, currency)}</span>
        </p>
      )}
      {!quote.addVat && <p className="text-[0.8125rem] text-muted">{t('noVatShort')}</p>}
    </div>
  );
}
