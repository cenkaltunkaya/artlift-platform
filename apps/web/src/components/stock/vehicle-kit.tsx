'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListChecks, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MaterialSearch, type PickedMaterial } from '@/components/stock/material-search';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/field';
import { Badge, Card, CardHeader, EmptyState } from '@/components/ui/misc';
import { api, ApiError, put } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { depotOption, toNumber, useStockFormat, type Depot, type DepotDetail } from '@/lib/stock';

/** "Eksikleri tamamla": merkezden bu araca, eksik miktarlarla dolu transfer formu. */
export const fillMissingHref = (depotId: string) => `/stock/movements/new?type=TRANSFER&target=${depotId}&fill=missing`;

/**
 * Araç donanım listesi (19.12 kullanıcı denemesi): her araçta hep bulunması gereken parçalar ve miktarları.
 * Eksik kalanlar üstte; sayfa başındaki "Eksikleri tamamla" ile merkezden gönderilir.
 */
export function VehicleKitCard({ depot, canManage, onSaved }: { depot: DepotDetail; canManage: boolean; onSaved: () => void }) {
  const t = useTranslations('stock.depots.kit');
  const f = useStockFormat();
  const [editing, setEditing] = useState(false);
  const kit = depot.items.filter((i) => i.target !== null);
  kit.sort((a, b) => Number((b.missing ?? 0) > 0) - Number((a.missing ?? 0) > 0));
  const archived = !!depot.archivedAt;

  return (
    <Card data-testid="vehicle-kit">
      {editing && <KitDialog depot={depot} onClose={() => setEditing(false)} onSaved={onSaved} />}
      <CardHeader
        icon={<ListChecks />}
        title={t('title')}
        description={kit.length ? (depot.missingCount ? t('summaryMissing', { count: kit.length, missing: depot.missingCount }) : t('summaryOk', { count: kit.length })) : t('hint')}
        actions={
          canManage && !archived && kit.length > 0 ? (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              {t('edit')}
            </Button>
          ) : undefined
        }
      />
      {kit.length ? (
        <ul className="divide-y divide-line">
            {kit.map((i) => {
              const short = (i.missing ?? 0) > 0;
              return (
                <li key={i.material.id}>
                  <Link href={`/stock/materials/${i.material.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{i.material.name}</span>
                      <span className="block truncate text-sm text-muted">{i.material.code}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className={cn('text-sm tabular-nums', short ? 'font-medium text-ink' : 'text-muted')}>
                        {t('haveOf', { have: f.qty(Math.max(i.quantity, 0)), target: f.qtyUnit(i.target, i.material.unit) })}
                      </span>
                      {short ? (
                        <Badge tone="warning">
                          {t('missing', { qty: f.qtyUnit(i.missing, i.material.unit) })}
                        </Badge>
                      ) : (
                        <Badge tone="success">{t('complete')}</Badge>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
      ) : (
        <EmptyState
          icon={<ListChecks className="size-8" />}
          title={t('emptyTitle')}
          description={t('emptyText')}
          action={
            canManage && !archived ? (
              <Button onClick={() => setEditing(true)}>
                <ListChecks className="size-4" aria-hidden />
                {t('create')}
              </Button>
            ) : undefined
          }
        />
      )}
    </Card>
  );
}

type Row = PickedMaterial & { target: string };

function KitDialog({ depot, onClose, onSaved }: { depot: DepotDetail; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('stock.depots.kit');
  const tc = useTranslations('common');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useStockFormat();
  const [rows, setRows] = useState<Row[]>(() =>
    depot.items.filter((i) => i.target !== null).map((i) => ({ id: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, target: f.qty(i.target) })),
  );
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const vehicles = useQuery({ queryKey: ['depots', 'false', 'VEHICLE'], queryFn: () => api<Depot[]>('/depots?archived=false&type=VEHICLE') });
  const others = (vehicles.data ?? []).filter((v) => v.id !== depot.id);

  const setRow = (id: string, target: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, target } : r)));
  const copy = async (id: string) => {
    setCopyFrom(id);
    if (!id) return;
    try {
      const src = await api<DepotDetail>(`/depots/${id}`);
      const add = src.items.filter((i) => i.target !== null);
      if (!add.length) {
        toast.info(t('copyEmpty'));
        return;
      }
      // Diğer aracın listesi eklenir; aynı malzemede onun miktarı geçer.
      setRows((rs) => {
        const map = new Map(rs.map((r) => [r.id, r]));
        for (const i of add) map.set(i.material.id, { id: i.material.id, code: i.material.code, name: i.material.name, unit: i.material.unit, target: f.qty(i.target) });
        return [...map.values()];
      });
      toast.success(t('copied', { count: add.length }));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const save = async () => {
    const bad = rows.some((r) => !(toNumber(r.target) > 0));
    setInvalid(bad);
    if (bad) return;
    setBusy(true);
    try {
      await put(`/depots/${depot.id}/targets`, { version: depot.version, items: rows.map((r) => ({ materialId: r.id, target: toNumber(r.target) })) });
      void qc.invalidateQueries({ queryKey: ['depots'] });
      toast.success(t('saved'));
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof ApiError ? errorText(e) : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      icon={<ListChecks />}
      title={t('dialogTitle')}
      description={t('dialogText', { name: depot.name })}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} onClick={save}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {others.length > 0 && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">{t('copyFrom')}</span>
            <Select value={copyFrom} onChange={(e) => void copy(e.target.value)} aria-label={t('copyFrom')}>
              <option value="">{t('copyPick')}</option>
              {others.map((v) => (
                <option key={v.id} value={v.id}>
                  {depotOption(v)}
                </option>
              ))}
            </Select>
          </label>
        )}
        {rows.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-2 p-2 ps-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.name}</span>
                  <span className="block truncate text-xs text-muted">{r.code}</span>
                </span>
                <Input
                  id={`kit-${r.id}`}
                  aria-label={t('targetOf', { name: r.name })}
                  inputMode="decimal"
                  value={r.target}
                  onChange={(e) => setRow(r.id, e.target.value)}
                  aria-invalid={invalid && !(toNumber(r.target) > 0)}
                  className="h-11 w-20! text-end tabular-nums"
                  placeholder="0"
                />
                <span className="w-10 text-sm text-muted">{f.unit(r.unit)}</span>
                <Button variant="ghost" className="h-11" aria-label={t('remove', { name: r.name })} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {invalid && <p className="text-sm text-danger">{t('needTarget')}</p>}
        <MaterialSearch
          label={t('add')}
          exclude={rows.map((r) => r.id)}
          closeOnPick
          onPick={(m) => {
            setRows((rs) => [...rs, { ...m, target: '' }]);
            setTimeout(() => document.getElementById(`kit-${m.id}`)?.focus(), 50);
          }}
        />
      </div>
    </Dialog>
  );
}
