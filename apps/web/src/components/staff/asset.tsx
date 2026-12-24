'use client';
import { ASSET_RETURN_CONDITIONS, ASSET_TYPES } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, PackagePlus, PenLine, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { SignaturePad } from '@/components/maintenance/signature-pad';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { normDecimal } from '@/lib/quotes';
import { useMe } from '@/lib/session';
import { newClientId, submitAssetSign, type Asset, type AssetType, type Assignment } from '@/lib/staff';
import type { StaffRef } from '@/lib/types';
import { PdfButton } from '@/components/pdf-actions';

const blob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

/** Tutanak PDF bağlantısı (yalnızca imzalı zimmet; değer bilgisi PDF'e girmez). */
export function AssignmentPdfLink({ a }: { a: Assignment }) {
  const t = useTranslations('hr.asset');
  if (!a.signed) return null;
  return (
    <PdfButton size="sm" url={`/api/v1/asset-assignments/${a.id}/pdf`} filename={`${a.number}-zimmet-tutanagi.pdf`} label={t('pdf')} />
  );
}

/** "Teslim aldım" + imza (personel kendi telefonundan veya ofis). */
export function SignDialog({
  a,
  open,
  onOpenChange,
  onDone,
}: {
  a: Assignment;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations('hr.asset');
  const tc = useTranslations('common');
  const tp = useTranslations('pendingOps');
  const me = useMe();
  const errorText = useErrorText();
  const [name, setName] = useState(
    a.user?.id === me.user.id ? fullName(me.user) : a.user ? fullName(a.user) : '',
  );
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(newClientId);
  const submit = async () => {
    if (!sig) return;
    setBusy(true);
    try {
      // Çekim yoksa imza telefonda bekler ve çekim gelince gönderilir (Bekleyen işlemler).
      const r = await submitAssetSign({ clientId, assignmentId: a.id, signerName: name, signature: sig, label: `${a.number} ${a.asset?.name ?? ''}`.trim() });
      if (r.queued) toast.warning(tp('queued'));
      else toast.success(t('signed'));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      icon={<PenLine />}
      title={t('signTitle', { asset: a.asset?.name ?? '' })}
      description={t('signHint', { number: a.number })}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!sig || name.trim().length < 2} onClick={submit}>
            {t('received')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {a.conditionOut && <p className="text-sm">{t('conditionOutText', { text: a.conditionOut })}</p>}
        <Field label={t('signerName')}>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} className="h-12" />}
        </Field>
        <SignaturePad value={sig} onChange={setSig} label={t('signature')} />
      </div>
    </Dialog>
  );
}

/** Demirbaşı personele zimmetle: durum, isteğe bağlı imza (personel sonra kendi telefonundan da imzalayabilir). */
export function AssignDialog({
  asset,
  open,
  onOpenChange,
  onDone,
}: {
  asset: Asset;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations('hr.asset');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const staff = useQuery({
    queryKey: ['on-call', 'staff'],
    queryFn: () => api<(StaffRef & { onLeave: boolean })[]>('/on-call/staff'),
    enabled: open,
    staleTime: 60_000,
  });
  const [userId, setUserId] = useState('');
  const [condition, setCondition] = useState('');
  const [signNow, setSignNow] = useState(false);
  const [sig, setSig] = useState<string | null>(null);
  const [depotAction, setDepotAction] = useState<'' | 'TRANSFER_TO_NEW_OWNER' | 'KEEP'>('');
  const [needDepot, setNeedDepot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(newClientId);
  const person = staff.data?.find((s) => s.id === userId);

  const submit = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append(
        'data',
        JSON.stringify({
          userId,
          condition,
          signerName: sig && person ? fullName(person) : '',
          clientId,
          ...(depotAction ? { depotAction } : {}),
        }),
      );
      if (sig) form.append('signature', await blob(sig), 'imza.png');
      const r = await api<Assignment>(`/assets/${asset.id}/assign`, { method: 'POST', form });
      toast.success(t('assigned', { number: r.number }));
      onOpenChange(false);
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VEHICLE_DEPOT_DECISION_REQUIRED') setNeedDepot(true);
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      icon={<PackageCheck />}
      title={t('assignTitle', { asset: asset.name })}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!userId || (signNow && !sig) || (needDepot && !depotAction)}
            onClick={submit}
          >
            {t('assign')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('person')}>
          {(id) => (
            <Select id={id} value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t('choosePerson')}</option>
              {staff.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {fullName(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('conditionOut')}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={condition}
              maxLength={500}
              onChange={(e) => setCondition(e.target.value)}
            />
          )}
        </Field>
        {needDepot && (
          <Field label={t('depotQuestion')}>
            {(id) => (
              <Select
                id={id}
                value={depotAction}
                onChange={(e) => setDepotAction(e.target.value as typeof depotAction)}
              >
                <option value="">—</option>
                <option value="TRANSFER_TO_NEW_OWNER">{t('depotTransfer')}</option>
                <option value="KEEP">{t('depotKeep')}</option>
              </Select>
            )}
          </Field>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('signatureWhen')}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="signNow"
              checked={!signNow}
              onChange={() => setSignNow(false)}
              className="size-4 accent-(--color-brand)"
            />
            {t('signLater')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="signNow"
              checked={signNow}
              onChange={() => setSignNow(true)}
              className="size-4 accent-(--color-brand)"
            />
            {t('signHere')}
          </label>
        </fieldset>
        {signNow && <SignaturePad value={sig} onChange={setSig} label={t('signature')} />}
      </div>
    </Dialog>
  );
}

/** İade: durum (sağlam/hasarlı/kayıp), not, imza veya imzasız gerekçesi. */
export function ReturnDialog({
  a,
  open,
  onOpenChange,
  onDone,
}: {
  a: Assignment;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations('hr.asset');
  const tr = useTranslations('staff.returnCondition');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const [condition, setCondition] = useState<'OK' | 'DAMAGED' | 'LOST'>('OK');
  const [note, setNote] = useState('');
  const [sig, setSig] = useState<string | null>(null);
  const [missing, setMissing] = useState('');
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(newClientId);
  const submit = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append(
        'data',
        JSON.stringify({
          condition,
          note,
          signerName: sig && a.user ? fullName(a.user) : '',
          signatureMissingReason: sig ? '' : missing,
          clientId,
        }),
      );
      if (sig) form.append('signature', await blob(sig), 'imza.png');
      await api(`/asset-assignments/${a.id}/return`, { method: 'POST', form });
      toast.success(t('returned'));
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      icon={<Undo2 />}
      title={t('returnTitle', { number: a.number })}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={!sig && missing.trim().length < 3} onClick={submit}>
            {t('return')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('conditionIn')}>
          {(id) => (
            <Select
              id={id}
              value={condition}
              onChange={(e) => setCondition(e.target.value as typeof condition)}
            >
              {ASSET_RETURN_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {tr(c)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {condition !== 'OK' && <Alert tone="warning">{t('damageHint')}</Alert>}
        <Field label={t('note')}>
          {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <SignaturePad value={sig} onChange={setSig} label={t('signature')} />
        {!sig && (
          <Field label={t('noSignatureReason')}>
            {(id) => <Input id={id} value={missing} onChange={(e) => setMissing(e.target.value)} />}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/** Demirbaş kartı ekle / düzenle. Değer iç bilgidir (yalnızca asset.manage). */
export function AssetFormDialog({
  asset,
  open,
  onOpenChange,
  onDone,
}: {
  asset?: Asset;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (a: Asset) => void;
}) {
  const t = useTranslations('hr.asset');
  const ta = useTranslations('staff.assetType');
  const tc = useTranslations('common');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [v, setV] = useState({
    name: asset?.name ?? '',
    type: (asset?.type ?? 'TOOL') as AssetType,
    serial: asset?.serial ?? '',
    plate: asset?.plate ?? '',
    purchasedOn: asset?.purchasedOn ?? '',
    value: asset?.value ?? '',
    calibrationUntil: asset?.calibrationUntil ?? '',
    vehicleInspectionUntil: asset?.vehicleInspectionUntil ?? '',
    insuranceUntil: asset?.insuranceUntil ?? '',
    cascoUntil: asset?.cascoUntil ?? '',
    note: asset?.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV({ ...v, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    const body = {
      ...v,
      serial: v.serial || null,
      plate: v.plate || null,
      purchasedOn: v.purchasedOn || null,
      value: v.value ? (normDecimal(v.value) ?? v.value) : null,
      calibrationUntil: v.calibrationUntil || null,
      vehicleInspectionUntil: v.vehicleInspectionUntil || null,
      insuranceUntil: v.insuranceUntil || null,
      cascoUntil: v.cascoUntil || null,
    };
    try {
      const r = asset
        ? await api<Asset>(`/assets/${asset.id}`, {
            method: 'PATCH',
            body: { ...body, version: asset.version },
          })
        : await post<Asset>('/assets', body);
      toast.success(t('saved'));
      void qc.invalidateQueries({ queryKey: ['assets'] });
      onOpenChange(false);
      onDone(r);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const date = (
    k: 'purchasedOn' | 'calibrationUntil' | 'vehicleInspectionUntil' | 'insuranceUntil' | 'cascoUntil',
  ) => (
    <Field label={t(`field.${k}`)}>
      {(id) => <Input id={id} type="date" value={v[k]} onChange={set(k)} />}
    </Field>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      icon={<PackagePlus />}
      title={asset ? t('edit') : t('add')}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {tc('cancel')}
          </Button>
          <Button loading={busy} disabled={v.name.trim().length < 2} onClick={submit}>
            {tc('save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('field.name')} className="sm:col-span-2">
          {(id) => <Input id={id} value={v.name} onChange={set('name')} />}
        </Field>
        <Field label={t('field.type')}>
          {(id) => (
            <Select id={id} value={v.type} onChange={set('type')}>
              {ASSET_TYPES.map((k) => (
                <option key={k} value={k}>
                  {ta(k)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('field.serial')}>
          {(id) => <Input id={id} value={v.serial} onChange={set('serial')} />}
        </Field>
        {v.type === 'VEHICLE' && (
          <Field label={t('field.plate')}>
            {(id) => <Input id={id} value={v.plate} onChange={set('plate')} />}
          </Field>
        )}
        {date('purchasedOn')}
        <Field label={t('field.value')} hint={t('valueHint')}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} inputMode="decimal" value={v.value} onChange={set('value')} />
          )}
        </Field>
        {v.type === 'MEASURING' && date('calibrationUntil')}
        {v.type === 'VEHICLE' && (
          <>
            {date('vehicleInspectionUntil')}
            {date('insuranceUntil')}
            {date('cascoUntil')}
          </>
        )}
        <Field label={t('field.note')} className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={2} value={v.note} onChange={set('note')} />}
        </Field>
      </div>
    </Dialog>
  );
}
