'use client';
import type { PurchaseOrderStatus, StockMovementType, StockUnit } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { useStockFormat } from '@/lib/stock';

// Hareket türü bir durum değil, tür etiketidir: renksiz. (Kırmızı "Çıkış" hata gibi okunuyordu.)
const TONES: Record<StockMovementType, 'neutral'> = {
  IN: 'neutral',
  OUT: 'neutral',
  TRANSFER: 'neutral',
  COUNT: 'neutral',
  USAGE: 'neutral',
  REVERSAL: 'neutral',
};

export function MovementTypeBadge({ type }: { type: StockMovementType }) {
  const t = useTranslations('stock.movementType');
  return <Badge tone={TONES[type]}>{t(type)}</Badge>;
}

/** Kritik altı / eksi stok işaretleri. */
export function StockFlags({ belowCritical, negative, className }: { belowCritical: boolean; negative: boolean; className?: string }) {
  const t = useTranslations('stock');
  if (!belowCritical && !negative) return null;
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)}>
      {negative && <Badge tone="danger">{t('negative')}</Badge>}
      {belowCritical && !negative && <Badge tone="warning">{t('belowCritical')}</Badge>}
    </span>
  );
}

/** "Arıza ve bakım listesinde göster" işaretli malzeme etiketi. */
export function FieldListTag({ className }: { className?: string }) {
  const t = useTranslations('stock');
  return (
    <Badge tone="brand" className={className}>
      {t('fieldListTag')}
    </Badge>
  );
}

/** Miktar ve birim: eksi kırmızı, sıfır soluk. Rakam her dilde soldan sağa okunur. */
export function Qty({ value, unit, className }: { value: number; unit?: StockUnit | null; className?: string }) {
  const f = useStockFormat();
  return (
    <span className={cn('whitespace-nowrap', value < 0 ? 'font-semibold text-danger' : value === 0 ? 'text-muted' : '', className)}>
      <bdi className="tabular-nums">{f.qty(value)}</bdi>
      {unit && <span className="ms-1 text-[0.9em] font-normal text-muted">{f.unit(unit)}</span>}
    </span>
  );
}

const PO_TONES: Record<PurchaseOrderStatus, 'neutral' | 'brand' | 'warning' | 'success'> = {
  OPEN: 'brand',
  PARTIAL: 'warning',
  RECEIVED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
};

export function PurchaseOrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const t = useTranslations('stock.purchaseOrders.status');
  return <Badge tone={PO_TONES[status]}>{t(status)}</Badge>;
}
