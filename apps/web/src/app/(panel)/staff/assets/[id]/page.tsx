'use client';
import { useQuery } from '@tanstack/react-query';
import { Package, PackageCheck, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { AssetFormDialog, AssignDialog } from '@/components/staff/asset';
import { AssignmentRows } from '@/components/staff/assignments';
import { AssetStatusBadge, InfoRow } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import { fileUrl, type Asset } from '@/lib/staff';
import { thumbUrl } from '@/lib/thumb';
import { MediaLink } from '@/components/ui/media-viewer';

/** Demirbaş kartı: bilgiler, şu an kimde, zimmet geçmişi ve tutanaklar. */
export default function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('hr.asset');
  const ta = useTranslations('staff.assetType');
  const can = useCan();
  const day = useDay();
  const f = useQuoteFormat();
  const [assign, setAssign] = useState(false);
  const [edit, setEdit] = useState(false);
  const q = useQuery({ queryKey: ['assets', id], queryFn: () => api<Asset>(`/assets/${id}`), retry: false });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const a = q.data;
  const manage = can('asset.manage');
  const dates = (
    ['purchasedOn', 'calibrationUntil', 'vehicleInspectionUntil', 'insuranceUntil', 'cascoUntil'] as const
  ).filter((k) => a[k]);
  return (
    <div className="flex flex-col gap-5">
      <div>
        <BackLink href="/staff/assets">{t('listTitle')}</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-4">
            <HeaderIcon>
              <Package />
            </HeaderIcon>
            <h1 className="title-record">{a.name}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="font-mono">{a.code}</span>
              <span>{ta(a.type)}</span>
              <AssetStatusBadge status={a.status} />
            </p>
          </div>
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setEdit(true)}>
                <Pencil className="size-4" aria-hidden />
                {t('edit')}
              </Button>
              {a.status === 'IN_STOCK' && (
                <Button onClick={() => setAssign(true)}>
                  <PackageCheck className="size-4" aria-hidden />
                  {t('assign')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <Card className="divide-y divide-line px-4">
        {a.current?.user && <InfoRow label={t('currentHolder')}>{fullName(a.current.user)}</InfoRow>}
        {a.serial && <InfoRow label={t('field.serial')}>{a.serial}</InfoRow>}
        {a.plate && <InfoRow label={t('field.plate')}>{a.plate}</InfoRow>}
        {dates.map((k) => (
          <InfoRow key={k} label={t(`field.${k}`)}>
            {day(a[k])}
          </InfoRow>
        ))}
        {manage && a.value !== undefined && (
          <InfoRow label={t('field.value')}>{a.value ? f.money(a.value) : '—'}</InfoRow>
        )}
        {a.note && <InfoRow label={t('field.note')}>{a.note}</InfoRow>}
      </Card>
      {a.photoFileIds.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {a.photoFileIds.map((fid, i) => (
            <MediaLink key={fid} items={a.photoFileIds.map((x, k) => ({ url: fileUrl.asset(a.id, x), label: t('photoAlt', { n: k + 1 }) }))} index={i}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                loading="lazy"
                decoding="async"
                src={thumbUrl(fileUrl.asset(a.id, fid))}
                alt={t('photoAlt', { n: i + 1 })}
                className="aspect-square w-full rounded-lg border border-line object-cover"
              />
            </MediaLink>
          ))}
        </div>
      )}
      <Card>
        <CardHeader title={t('historyTitle')} />
        <AssignmentRows
          items={(a.history ?? []).map((h) => ({
            ...h,
            asset: { id: a.id, code: a.code, name: a.name, type: a.type, serial: a.serial, plate: a.plate },
          }))}
          canSign={manage}
          canReturn={manage}
          showUser
          onChanged={() => void q.refetch()}
        />
      </Card>
      {assign && <AssignDialog asset={a} open onOpenChange={setAssign} onDone={() => void q.refetch()} />}
      {edit && <AssetFormDialog asset={a} open onOpenChange={setEdit} onDone={() => void q.refetch()} />}
    </div>
  );
}
