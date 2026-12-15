'use client';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Badge } from '@/components/ui/misc';
import type { FieldPartView } from '@/lib/maintenance';
import { useStockFormat } from '@/lib/stock';

/** Bakım/arıza formundaki parçalar (ofis görünümü). Elle yazılanlar "kayıtsız parça" olarak işaretlenir. */
export function FieldPartsList({ parts, linkable }: { parts: FieldPartView[]; linkable?: boolean }) {
  const t = useTranslations('stock');
  const f = useStockFormat();
  return (
    <ul className="divide-y divide-line rounded-lg border border-line">
      {parts.map((p, i) => (
        <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
          <span className="min-w-0 flex-1">
            {linkable && p.materialId ? (
              <Link href={`/stock/materials/${p.materialId}`} className="hover:underline">
                {p.name}
              </Link>
            ) : (
              p.name
            )}
          </span>
          {!p.materialId && <Badge tone="warning">{t('unregisteredPart')}</Badge>}
          <span className="tabular-nums text-muted">
            × <bdi>{f.qty(p.quantity)}</bdi>
            {p.unit ? ` ${f.unit(p.unit)}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}
