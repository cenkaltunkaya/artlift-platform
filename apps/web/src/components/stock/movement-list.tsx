'use client';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Badge } from '@/components/ui/misc';
import { useDate } from '@/lib/format';
import { depotLabel, type Movement } from '@/lib/stock';
import { MovementTypeBadge, Qty } from './badges';

/** Hareketin depo yönü: "Merkez Depo → Araç 1". */
export function MovementRoute({ m }: { m: Movement }) {
  if (m.sourceDepot && m.targetDepot)
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {depotLabel(m.sourceDepot)}
        <ArrowRight className="size-3.5 shrink-0 rtl:rotate-180" aria-hidden />
        {depotLabel(m.targetDepot)}
      </span>
    );
  return <span>{depotLabel(m.targetDepot ?? m.sourceDepot)}</span>;
}

/**
 * Hareket listesi (kart içinde). materialId verilirse o malzemenin satırdaki imzalı miktarı gösterilir.
 */
export function MovementList({ items, materialId }: { items: Movement[]; materialId?: string }) {
  const t = useTranslations('stock.movements');
  const d = useDate();
  return (
    <ul className="divide-y divide-line">
      {items.map((m) => {
        const lines = materialId ? m.lines.filter((l) => l.material.id === materialId) : [];
        // Transferde iki satır (−/+) birbirini götürür; taşınan miktar gösterilir. Kalem sayısı da malzeme başına bir.
        const sum = m.type === 'TRANSFER' ? Math.abs(lines[0]?.quantity ?? 0) : lines.reduce((a, l) => a + l.quantity, 0);
        return (
          <li key={m.id}>
            <Link href={`/stock/movements/${m.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 active:bg-canvas sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[0.8125rem] font-medium" dir="ltr">
                    {m.number}
                  </span>
                  <MovementTypeBadge type={m.type} />
                  {m.reversedById && <Badge>{t('reversed')}</Badge>}
                </span>
                <span className="mt-0.5 block truncate text-sm text-muted">
                  <MovementRoute m={m} />
                </span>
                <span className="block truncate text-xs text-muted">
                  {[...new Set([d.dateTime(m.createdAt), m.ref?.number, m.reason, m.supplier].filter(Boolean))].join(' · ')}
                </span>
              </span>
              {materialId ? (
                lines.length > 0 && (
                  <Qty value={sum} unit={lines[0]!.material.unit} className="font-medium" />
                )
              ) : (
                <span className="text-sm text-muted">{t('lineCount', { count: new Set(m.lines.map((l) => l.material.id)).size })}</span>
              )}
              <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
