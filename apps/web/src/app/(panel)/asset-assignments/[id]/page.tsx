'use client';
import { useQuery } from '@tanstack/react-query';
import { PackageCheck, PenLine, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { use, useState } from 'react';
import { BackLink } from '@/components/registry/back-link';
import { AssignmentPdfLink, ReturnDialog, SignDialog } from '@/components/staff/asset';
import { InfoRow } from '@/components/staff/parts';
import { Button } from '@/components/ui/button';
import { Alert, Badge, Card, EmptyState, HeaderIcon, Skeleton } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import type { Assignment } from '@/lib/staff';

/** Zimmet kaydı (ZMT-...): imza bekliyorsa personel buradan "Teslim aldım" + imza atar; tutanak PDF'i açılır. */
export default function AssignmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('hr.asset');
  const ta = useTranslations('staff.assetType');
  const tr = useTranslations('staff.returnCondition');
  const can = useCan();
  const me = useMe();
  const d = useDate();
  const [sign, setSign] = useState(false);
  const [ret, setRet] = useState(false);
  const q = useQuery({
    queryKey: ['asset-assignment', id],
    queryFn: () => api<Assignment>(`/asset-assignments/${id}`),
    retry: false,
  });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!q.data) return <EmptyState title={t('notFound')} />;
  const a = q.data;
  const own = a.user?.id === me.user.id;
  const office = can('asset.read');
  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={office && a.asset ? `/staff/assets/${a.asset.id}` : '/me/assets'}>
          {office ? t('assetCard') : t('mineTitle')}
        </BackLink>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4">
          <HeaderIcon>
            <PackageCheck />
          </HeaderIcon>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{a.asset?.name}</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono">{a.number}</span>
            {a.asset && <span>{ta(a.asset.type)}</span>}
            {a.returnedAt ? (
              <Badge>{t('returnedShort')}</Badge>
            ) : a.signed ? (
              <Badge tone="success">{t('signedShort')}</Badge>
            ) : (
              <Badge tone="warning">{t('unsigned')}</Badge>
            )}
          </p>
        </div>
      </div>
      {!a.signed && !a.returnedAt && own && <Alert tone="warning">{t('pendingAlert', { count: 1 })}</Alert>}
      <Card className="divide-y divide-line px-4">
        {a.user && <InfoRow label={t('person')}>{fullName(a.user)}</InfoRow>}
        {a.asset?.serial && <InfoRow label={t('field.serial')}>{a.asset.serial}</InfoRow>}
        {a.asset?.plate && <InfoRow label={t('field.plate')}>{a.asset.plate}</InfoRow>}
        <InfoRow label={t('givenAt')}>
          {d.dateTime(a.givenAt)}
          {a.givenBy ? ` · ${fullName(a.givenBy)}` : ''}
        </InfoRow>
        {a.conditionOut && <InfoRow label={t('conditionOut')}>{a.conditionOut}</InfoRow>}
        {a.signed && (
          <InfoRow label={t('signedBy')}>
            {a.outSignerName} · {d.dateTime(a.outSignedAt)}
          </InfoRow>
        )}
        {a.returnedAt && (
          <InfoRow label={t('returnedAt')}>
            {d.dateTime(a.returnedAt)}
            {a.conditionIn ? ` · ${tr(a.conditionIn)}` : ''}
          </InfoRow>
        )}
        {a.inNote && <InfoRow label={t('note')}>{a.inNote}</InfoRow>}
      </Card>
      <div className="flex flex-wrap gap-2">
        {!a.signed && !a.returnedAt && (own || can('asset.manage')) && (
          <Button className="h-12 flex-1 text-base sm:flex-none" onClick={() => setSign(true)}>
            <PenLine className="size-5" aria-hidden />
            {t('signButton')}
          </Button>
        )}
        <AssignmentPdfLink a={a} />
        {can('asset.manage') && !a.returnedAt && (
          <Button variant="secondary" onClick={() => setRet(true)}>
            <Undo2 className="size-4" aria-hidden />
            {t('return')}
          </Button>
        )}
      </div>
      {sign && <SignDialog a={a} open onOpenChange={setSign} onDone={() => void q.refetch()} />}
      {ret && <ReturnDialog a={a} open onOpenChange={setRet} onDone={() => void q.refetch()} />}
    </div>
  );
}
