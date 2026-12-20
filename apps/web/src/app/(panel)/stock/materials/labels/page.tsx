'use client';
import { MATERIAL_QR_PATH } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { Printer, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { Suspense, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useMe } from '@/lib/session';
import type { StockUnit } from '@artlift/shared';
import { useStockFormat } from '@/lib/stock';

type Label = { id: string; code: string; name: string; unit: StockUnit; shelfLocation: string | null; category: string | null };
const PER_SHEET = 24;

/**
 * Malzeme raf etiketleri: asansör etiketleriyle aynı A4 yaprak (3 × 8, 70×37 mm). QR, /stock/m/<kod> adresine gider;
 * telefonun kendi kamerasıyla okutulunca malzeme kartı, uygulamadaki "Okut" ile sayım/hareket satırı açılır.
 * Raf yerine göre dizilir: etiketler rafa sırayla yapıştırılır.
 */
function Labels() {
  const t = useTranslations('stock.labels');
  const tm = useTranslations('stock.materials');
  const me = useMe();
  const f = useStockFormat();
  const params = useSearchParams();
  const [skip, setSkip] = useState(0);
  const ids = params.get('ids')?.split(',').filter(Boolean);
  const body = ids?.length ? { ids } : { q: params.get('q') || undefined, category: params.get('category') || undefined };
  const labels = useQuery({ queryKey: ['material-labels', body], queryFn: () => post<Label[]>('/materials/labels', body) });
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const cells: (Label | null)[] = [...Array<null>(skip).fill(null), ...(labels.data ?? [])];
  const sheets = Array.from({ length: Math.ceil(cells.length / PER_SHEET) }, (_, i) => cells.slice(i * PER_SHEET, (i + 1) * PER_SHEET));
  const filter = [params.get('q'), params.get('category')].filter(Boolean).join(' · ');

  return (
    <div>
      <div className="print:hidden">
        <BackLink href={ids?.length === 1 ? `/stock/materials/${ids[0]}` : '/stock/materials'}>{ids?.length === 1 ? (labels.data?.[0]?.name ?? tm('title')) : tm('title')}</BackLink>
        <PageHeader
          icon={<QrCode />}
          title={t('title')}
          description={t('description')}
          actions={
            <Button onClick={() => window.print()} disabled={!labels.data?.length}>
              <Printer className="size-4" aria-hidden />
              {t('print')}
            </Button>
          }
        />
        <Card className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-3 p-4">
          <Field label={t('skip')} hint={t('skipHint')} className="max-w-48">
            {(id, d) => (
              <Input id={id} aria-describedby={d} type="number" min={0} max={PER_SHEET - 1} value={skip} onChange={(e) => setSkip(Math.max(0, Math.min(PER_SHEET - 1, Number(e.target.value) || 0)))} />
            )}
          </Field>
          {labels.data && (
            <p className="pb-2 text-sm text-muted">
              {t('count', { count: labels.data.length, sheets: sheets.length })}
              {filter && !ids?.length && ` · ${t('filter', { filter })}`}
            </p>
          )}
        </Card>
      </div>

      {labels.isLoading ? (
        <Skeleton className="h-96" />
      ) : !labels.data?.length ? (
        <EmptyState icon={<QrCode />} title={t('none')} />
      ) : (
        <div className="label-sheets flex flex-col items-center gap-6 overflow-x-auto print:block print:gap-0">
          {sheets.map((sheet, si) => (
            <div key={si} className="label-sheet bg-white shadow-sm ring-1 ring-line print:shadow-none print:ring-0">
              {sheet.map((l, i) =>
                l ? (
                  <div key={l.id} className="label-cell">
                    <QRCodeSVG value={`${origin}${MATERIAL_QR_PATH}${encodeURIComponent(l.code)}`} size={96} level="M" marginSize={0} className="label-qr" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[7.5pt] font-semibold text-black">{me.tenant.name}</p>
                      <p className="mt-[1mm] font-mono text-[12pt] leading-none font-bold text-black">{l.code}</p>
                      <p className="mt-[1.2mm] line-clamp-2 text-[8pt] leading-tight font-medium text-black">{l.name}</p>
                      <p className="mt-[1mm] truncate text-[6.5pt] text-neutral-600">
                        {[l.shelfLocation && t('shelf', { shelf: l.shelfLocation }), f.unit(l.unit)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div key={`e${i}`} className="label-cell" />
                ),
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function MaterialLabelsPage() {
  return (
    <Suspense>
      <Labels />
    </Suspense>
  );
}
