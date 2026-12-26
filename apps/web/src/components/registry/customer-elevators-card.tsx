'use client';
import { QUICK_ELEVATOR_MAX } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, MapPin, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ElevatorIcon } from '@/components/icons';
import { RunStateBadge } from '@/components/faults/badges';
import { Button, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useCan } from '@/lib/session';
import type { Building, Elevator, Page } from '@/lib/types';
import { CountStepper } from './count-stepper';
import { ElevatorTile } from './elevator-tile';
import { LabelBadge } from './label-badge';

/**
 * Tek binalı (ya da henüz binasız) caride "Binalar" kartının yerine geçer (26.12.2026 Cenk): bina katmanı
 * gösterilmez, asansörler doğrudan cari sayfasında listelenir ve buradan eklenir. Bina kaydı arka planda durur
 * (konum, bölge, yönetici onda); "Konum ve yönetici" ile açılır. İkinci blok eklenince sayfa "Binalar" kartına döner.
 */
export function CustomerElevatorsCard({ customerId, building, archived, onChanged }: { customerId: string; building: Building | null; archived: boolean; onChanged: () => void }) {
  const t = useTranslations('customers.elevatorsCard');
  const te = useTranslations('elevators');
  const tb = useTranslations('buildings');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [adding, setAdding] = useState(false);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);

  const key = ['elevators', 'of-customer', customerId];
  const list = useQuery({ queryKey: key, queryFn: () => api<Page<Elevator>>(`/elevators?customerId=${customerId}&limit=200`), enabled: can('elevator.read') });
  const rows = list.data?.items ?? [];
  // Bina yokken ilk asansör binayı da açar; bina açma izni olmayan rol o durumda ekleyemez.
  const canAdd = can('elevator.create') && !archived && (!!building || can('building.create'));

  const add = async () => {
    setBusy(true);
    try {
      const r = await post<{ items: Elevator[] }>(`/customers/${customerId}/elevators`, { count, baseName: te('defaultName') });
      toast.success(t('added', { count: r.items.length }));
      setAdding(false);
      setCount(1);
      await qc.invalidateQueries({ queryKey: key });
      onChanged();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-testid="customer-elevators">
      <CardHeader
        icon={<ElevatorIcon />}
        title={t('title')}
        summary={list.data ? t('summary', { count: rows.length }) : undefined}
        actions={
          canAdd && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          )
        }
      />
      {list.isLoading ? (
        <Skeleton className="m-4 h-16" />
      ) : rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((e) => (
            <li key={e.id}>
              <Link href={`/elevators/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                <ElevatorTile type={e.type} runState={e.runState} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {e.name}
                    <RunStateBadge state={e.runState} hideWorking />
                    {/* Hızlı eklenen asansörün kimlik numarası boştur; tamamlanması gerektiği satırda görünür. */}
                    {!e.identityNo && <Badge tone="warning">{t('incomplete')}</Badge>}
                  </span>
                  <span className="block font-mono text-xs text-muted">{e.code}</span>
                </span>
                <LabelBadge color={e.labelColor} validUntil={e.labelValidUntil} />
                <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('empty')} description={canAdd ? t('emptyHint') : undefined} />
      )}
      {!archived && (building || can('building.create')) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
          {building && can('building.read') && (
            <LinkButton href={`/buildings/${building.id}`} size="sm" variant="ghost">
              <MapPin className={building.latitude === null ? 'size-4 text-warning' : 'size-4'} aria-hidden />
              {t('location')}
              {building.latitude === null && <span className="text-warning">· {tb('noLocation')}</span>}
            </LinkButton>
          )}
          {can('building.create') && (
            <LinkButton href={`/buildings/new?customer=${customerId}`} size="sm" variant="ghost">
              <Plus className="size-4" aria-hidden />
              {t('addBlock')}
            </LinkButton>
          )}
        </div>
      )}
      <Dialog
        open={adding}
        onOpenChange={(o) => !busy && setAdding(o)}
        title={t('addTitle')}
        description={t('addText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)} disabled={busy}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} onClick={add} data-testid="quick-elevators-submit">
              {t('addSubmit', { count })}
            </Button>
          </>
        }
      >
        <div className="flex flex-col items-center gap-2 py-2">
          <span id="quick-elevator-count-label" className="text-sm text-muted">
            {t('howMany')}
          </span>
          <CountStepper value={count} onChange={setCount} min={1} max={QUICK_ELEVATOR_MAX} describedBy="quick-elevator-count-label" decreaseLabel={t('decrease')} increaseLabel={t('increase')} />
        </div>
      </Dialog>
    </Card>
  );
}
