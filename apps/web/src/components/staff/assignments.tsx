'use client';
import { PackageCheck, PenLine, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState } from '@/components/ui/misc';
import { fullName, useDate } from '@/lib/format';
import type { Assignment } from '@/lib/staff';
import { AssignmentPdfLink, ReturnDialog, SignDialog } from './asset';

/**
 * Zimmet satırları: imza bekleyen "Teslim aldım" ile imzalanır, imzalı olanın tutanağı açılır.
 * `canSign`: personelin kendisi veya ofis; `canReturn`: yalnızca asset.manage.
 */
export function AssignmentRows({
  items,
  canSign,
  canReturn,
  showUser,
  onChanged,
}: {
  items: Assignment[];
  canSign?: boolean;
  canReturn?: boolean;
  showUser?: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations('hr.asset');
  const ta = useTranslations('staff.assetType');
  const tr = useTranslations('staff.returnCondition');
  const d = useDate();
  const [sign, setSign] = useState<Assignment | null>(null);
  const [ret, setRet] = useState<Assignment | null>(null);
  if (!items.length) return <EmptyState icon={<PackageCheck />} title={t('emptyAssignments')} />;
  return (
    <>
      <ul className="divide-y divide-line">
        {items.map((a) => (
          <li key={a.id} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-start gap-3">
              <span className="min-w-0 flex-1">
                <Link href={`/asset-assignments/${a.id}`} className="block font-medium hover:underline">
                  {a.asset?.name ?? a.number}
                </Link>
                <span className="block text-[0.8125rem] text-muted">
                  {a.asset ? `${ta(a.asset.type)} · ` : ''}
                  <span className="font-mono">{a.number}</span>
                  {showUser && a.user ? ` · ${fullName(a.user)}` : ''} · {d.date(a.givenAt)}
                </span>
                {a.asset?.serial && (
                  <span className="block text-xs text-muted">
                    {t('serialShort', { serial: a.asset.serial })}
                  </span>
                )}
              </span>
              {a.returnedAt ? (
                <Badge tone={a.conditionIn === 'OK' ? 'neutral' : 'danger'}>
                  {a.conditionIn ? tr(a.conditionIn) : t('returnedShort')}
                </Badge>
              ) : a.signed ? (
                <Badge tone="success">{t('signedShort')}</Badge>
              ) : (
                <Badge tone="warning">{t('unsigned')}</Badge>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {canSign && !a.signed && !a.returnedAt && (
                <Button size="touch" className="flex-1 sm:flex-none" onClick={() => setSign(a)}>
                  <PenLine className="size-4" aria-hidden />
                  {t('signButton')}
                </Button>
              )}
              <AssignmentPdfLink a={a} />
              {canReturn && !a.returnedAt && (
                <Button size="sm" variant="secondary" onClick={() => setRet(a)}>
                  <Undo2 className="size-4" aria-hidden />
                  {t('return')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {sign && <SignDialog a={sign} open onOpenChange={(o) => !o && setSign(null)} onDone={onChanged} />}
      {ret && <ReturnDialog a={ret} open onOpenChange={(o) => !o && setRet(null)} onDone={onChanged} />}
    </>
  );
}
