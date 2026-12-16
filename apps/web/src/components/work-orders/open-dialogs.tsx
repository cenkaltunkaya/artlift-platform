'use client';
import { DRIVE_TYPES, WORK_ORDER_TYPES, type DriveType, type WorkOrderType } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/quotes/customer-picker';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import type { Building, Elevator, Page } from '@/lib/types';
import type { WorkOrderDetail } from '@/lib/work-orders';

export type PendingQuote = {
  id: string;
  displayNumber: string;
  type: 'REVISION' | 'INSTALLATION' | string;
  title: string;
  customer: { id: string; name: string; status: 'ACTIVE' | 'PROSPECT' };
  building: { id: string; name: string } | null;
};

function DriveTypeSelect({
  value,
  onChange,
}: {
  value: DriveType | '';
  onChange: (v: DriveType | '') => void;
}) {
  const t = useTranslations('workOrders');
  return (
    <Field label={t('open.driveType')} hint={t('open.driveTypeHint')}>
      {(id, d) => (
        <Select
          id={id}
          aria-describedby={d}
          value={value}
          onChange={(e) => onChange(e.target.value as DriveType | '')}
        >
          <option value="">{t('open.driveTypeLater')}</option>
          {DRIVE_TYPES.map((k) => (
            <option key={k} value={k}>
              {t(`driveType.${k}`)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/**
 * Onaylı revizyon/montaj teklifinden iş emri. Montajda yeni asansörün adı ve tahrik tipi sorulur
 * (teklifte bina yoksa bina da seçilir); aday caride önce "Müşteriye dönüştür" istenir.
 */
export function OpenFromQuoteDialog({
  quote,
  open,
  onOpenChange,
}: {
  quote: PendingQuote | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations('workOrders.open');
  const tc = useTranslations('common');
  const tq = useTranslations('quotes.type');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [buildingId, setBuildingId] = useState('');
  const [elevatorName, setElevatorName] = useState('');
  const [driveType, setDriveType] = useState<DriveType | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installation = quote?.type === 'INSTALLATION';
  const needBuilding = !!quote && !quote.building;
  const buildings = useQuery({
    queryKey: ['buildings', 'of', quote?.customer.id, 'wo'],
    queryFn: () => api<Page<Building>>(`/buildings?customerId=${quote!.customer.id}&limit=200`),
    enabled: open && needBuilding,
  });
  if (!quote) return null;
  const prospect = quote.customer.status === 'PROSPECT';
  const ready = !prospect && (!needBuilding || !!buildingId);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (needBuilding) body.buildingId = buildingId;
      if (installation) {
        if (elevatorName.trim()) body.elevatorName = elevatorName.trim();
        if (driveType) body.driveType = driveType;
      }
      const w = await post<WorkOrderDetail>(`/work-orders/from-quote/${quote.id}`, body);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
      toast.success(t('opened', { number: w.number }));
      onOpenChange(false);
      router.push(`/work-orders/${w.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('fromQuoteTitle', { number: quote.displayNumber })}
      description={`${tq(quote.type as 'REVISION')} · ${quote.customer.name}${quote.building ? ` · ${quote.building.name}` : ''}`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={submit}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {prospect ? (
          <Alert tone="warning">
            {t('prospect')}{' '}
            <Link href={`/customers/${quote.customer.id}`} className="font-medium underline">
              {t('openCustomer')}
            </Link>
          </Alert>
        ) : (
          <p className="text-sm text-muted">{installation ? t('installationText') : t('revisionText')}</p>
        )}
        {!prospect && needBuilding && (
          <Field label={t('building')}>
            {(id) => (
              <Select id={id} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                <option value="">{t('chooseBuilding')}</option>
                {(buildings.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {!prospect && installation && (
          <>
            <Field label={t('elevatorName')} hint={t('elevatorNameHint')}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  value={elevatorName}
                  placeholder={quote.title || t('elevatorNamePlaceholder')}
                  onChange={(e) => setElevatorName(e.target.value)}
                  maxLength={200}
                />
              )}
            </Field>
            <DriveTypeSelect value={driveType} onChange={setDriveType} />
          </>
        )}
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}

/** Teklifsiz iş emri (workorder.manage): gerekçe zorunlu (ör. garanti kapsamı). */
export function NewWorkOrderDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations('workOrders.open');
  const tw = useTranslations('workOrders');
  const tc = useTranslations('common');
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [type, setType] = useState<WorkOrderType>('REVISION');
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [buildingId, setBuildingId] = useState('');
  const [elevatorIds, setElevatorIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [elevatorName, setElevatorName] = useState('');
  const [driveType, setDriveType] = useState<DriveType | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buildings = useQuery({
    queryKey: ['buildings', 'of', customer?.id, 'wo'],
    queryFn: () => api<Page<Building>>(`/buildings?customerId=${customer!.id}&limit=200`),
    enabled: !!customer,
  });
  const elevators = useQuery({
    queryKey: ['elevators', 'of', customer?.id, buildingId, 'wo'],
    queryFn: () =>
      api<Page<Elevator>>(`/elevators?customerId=${customer!.id}&buildingId=${buildingId}&limit=200`),
    enabled: !!customer && !!buildingId,
  });
  const ready =
    !!customer &&
    customer.status !== 'PROSPECT' &&
    !!buildingId &&
    reason.trim().length >= 3 &&
    (type === 'INSTALLATION' || elevatorIds.length > 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const w = await post<WorkOrderDetail>('/work-orders', {
        type,
        customerId: customer!.id,
        buildingId,
        elevatorIds,
        title: title.trim(),
        reason: reason.trim(),
        ...(type === 'INSTALLATION' && !elevatorIds.length
          ? { elevatorName: elevatorName.trim() || undefined, driveType: driveType || undefined }
          : {}),
      });
      void qc.invalidateQueries({ queryKey: ['work-orders'] });
      toast.success(t('opened', { number: w.number }));
      onOpenChange(false);
      router.push(`/work-orders/${w.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title={t('newTitle')}
      description={t('newText')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={submit}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label={t('type')} className="grid grid-cols-2 gap-2">
          {WORK_ORDER_TYPES.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={type === k}
              onClick={() => setType(k)}
              className={cn(
                'min-h-11 rounded-lg border px-2 text-sm font-medium',
                type === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted',
              )}
            >
              {tw(`type.${k}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('customer')}</span>
          <CustomerPicker
            value={customer}
            onChange={(c) => {
              setCustomer(c);
              setBuildingId('');
              setElevatorIds([]);
            }}
          />
          {customer?.status === 'PROSPECT' && <Alert tone="warning">{t('prospect')}</Alert>}
        </div>
        {customer && (
          <Field label={t('building')}>
            {(id) => (
              <Select
                id={id}
                value={buildingId}
                onChange={(e) => {
                  setBuildingId(e.target.value);
                  setElevatorIds([]);
                }}
              >
                <option value="">{t('chooseBuilding')}</option>
                {(buildings.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {buildingId && (elevators.data?.items.length ?? 0) > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">
              {type === 'REVISION' ? t('elevators') : t('elevatorsInstallation')}
            </legend>
            {elevators.data!.items.map((e) => (
              <Checkbox
                key={e.id}
                label={`${e.name} (${e.code})`}
                checked={elevatorIds.includes(e.id)}
                onChange={(ev) =>
                  setElevatorIds((ids) =>
                    ev.target.checked ? [...ids, e.id] : ids.filter((x) => x !== e.id),
                  )
                }
              />
            ))}
          </fieldset>
        )}
        {type === 'INSTALLATION' && !elevatorIds.length && buildingId && (
          <>
            <Field label={t('elevatorName')} hint={t('elevatorNameHint')}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  value={elevatorName}
                  onChange={(e) => setElevatorName(e.target.value)}
                  maxLength={200}
                />
              )}
            </Field>
            <DriveTypeSelect value={driveType} onChange={setDriveType} />
          </>
        )}
        <Field label={t('title')}>
          {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />}
        </Field>
        <Field label={t('reason')} hint={t('reasonHint')}>
          {(id, d) => (
            <Textarea
              id={id}
              aria-describedby={d}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
            />
          )}
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}
