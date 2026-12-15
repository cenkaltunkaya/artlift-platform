'use client';
import { useQuery } from '@tanstack/react-query';
import { Printer, QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { getLabelIds } from '@/lib/labels';
import { useMe } from '@/lib/session';

type Label = { id: string; code: string; name: string; building: { name: string; address: string | null; district: string | null; city: string | null } };
const PER_SHEET = 24;

/**
 * QR etiketleri: A4, 3 sütun × 8 satır, 70×37 mm. Yazdırırken yalnızca etiket alanı basılır
 * (panel çerçevesi ve düğmeler gizlenir). QR, /q/<kod> adresine gider.
 */
export default function LabelsPage() {
  const t = useTranslations('labels');
  const te = useTranslations('elevators');
  const me = useMe();
  const [ids, setIds] = useState<string[] | null>(null);
  const [skip, setSkip] = useState(0);
  useEffect(() => setIds(getLabelIds()), []);

  const labels = useQuery({
    queryKey: ['labels', ids],
    queryFn: () => post<Label[]>('/elevators/labels', { ids }),
    enabled: !!ids?.length,
  });
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const cells: (Label | null)[] = [...Array<null>(skip).fill(null), ...(labels.data ?? [])];
  const sheets = Array.from({ length: Math.ceil(cells.length / PER_SHEET) }, (_, i) => cells.slice(i * PER_SHEET, (i + 1) * PER_SHEET));

  return (
    <div>
      <div className="print:hidden">
        <BackLink href="/elevators">{te('title')}</BackLink>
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
        <Card className="mb-6 p-4">
          <Field label={t('skip')} hint={t('skipHint')} className="max-w-48">
            {(id, d) => (
              <Input id={id} aria-describedby={d} type="number" min={0} max={PER_SHEET - 1} value={skip} onChange={(e) => setSkip(Math.max(0, Math.min(PER_SHEET - 1, Number(e.target.value) || 0)))} />
            )}
          </Field>
        </Card>
      </div>

      {ids !== null && !ids.length ? (
        <EmptyState title={t('none')} />
      ) : labels.isLoading || ids === null ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="label-sheets flex flex-col items-center gap-6 overflow-x-auto print:block print:gap-0">
          {sheets.map((sheet, si) => (
            <div key={si} className="label-sheet bg-white shadow-sm ring-1 ring-line print:shadow-none print:ring-0">
              {sheet.map((l, i) =>
                l ? (
                  <div key={l.id} className="label-cell">
                    <QRCodeSVG value={`${origin}/q/${l.code}`} size={96} level="M" marginSize={0} className="label-qr" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[7.5pt] font-semibold text-black">{me.tenant.name}</p>
                      <p className="mt-[1mm] font-mono text-[12pt] leading-none font-bold text-black">{l.code}</p>
                      <p className="mt-[1.2mm] line-clamp-2 text-[7pt] leading-tight text-black">
                        {l.building.name} – {l.name}
                      </p>
                      <p className="mt-[1mm] text-[6pt] text-neutral-600">{t('scanText')}</p>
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
