'use client';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { useDate } from '@/lib/format';
import type { PartWarranty } from '@/lib/part-requests';

/** Denetim 24.12.2026 (urun-19): asansöre takılmış, garantisi süren parçalar (yoksa kart görünmez). */
export function PartWarrantyCard({ elevatorId }: { elevatorId: string }) {
  const t = useTranslations('elevators.partWarranty');
  const d = useDate();
  const q = useQuery({ queryKey: ['elevator', elevatorId, 'part-warranties'], queryFn: () => api<{ items: PartWarranty[] }>(`/elevators/${elevatorId}/part-warranties`) });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Card data-testid="part-warranties">
      <CardHeader title={t('title')} description={t('description')} summary={t('summary', { count: items.length })} />
      <ul className="divide-y divide-line">
        {items.map((w) => (
          <li key={w.materialId} className="flex items-start gap-3 px-4 py-3 sm:px-5">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium break-words">
                {w.name} <span className="font-mono text-xs font-normal text-muted">{w.code}</span>
              </p>
              <p className="text-muted">{t('row', { usedOn: d.date(w.usedOn), until: d.date(w.warrantyUntil) })}</p>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
