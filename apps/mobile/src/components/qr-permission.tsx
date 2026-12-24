import { QR_PERMISSION_REASONS, type QrPermissionKind, type QrPermissionReason } from '@artlift/shared';
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { ApiError } from '../api/client';
import { useApp } from '../app-state';
import { useErrorText } from '../i18n';
import { Banner, Button, Field, P, Segmented } from '../ui/kit';

/** Sunucudaki izin satırı (yalnız ekranda gereken alanlar). */
export type QrPermissionView = { id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'USED'; usable: boolean; decisionNote: string; faultId: string | null; elevator: { code: string } | null; kind: QrPermissionKind };

/** Aynı iş (tür + asansör kodu + arıza) için en son istek. */
export function latestFor(items: QrPermissionView[], m: { kind: QrPermissionKind; code: string; faultId?: string }) {
  return items.find((r) => r.kind === m.kind && (m.kind === 'FAULT' ? r.faultId === m.faultId : r.elevator?.code.toUpperCase() === m.code.toUpperCase())) ?? null;
}

/**
 * Ar-Ge tur 6 kalanları (docs/01): QR zorunlu ve kişi atlayamıyorsa "QR okunmuyor mu? Ofisten izin iste". Neden seçilir,
 * istek ofise gider (çekim ister); onay gelene kadar 10 sn'de bir sorulur. Onaylanınca "QR'sız başlat" (tek seferlik).
 */
export function QrPermissionBlock({ kind, code, faultId, onUse, testID = 'qr-permission' }: { kind: QrPermissionKind; code: string; faultId?: string; onUse: (permissionId: string) => void; testID?: string }) {
  const { services, online } = useApp();
  const t = useTranslations('mobile.field.qrPermission');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<QrPermissionReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [req, setReq] = useState<QrPermissionView | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await services.api.get<{ items: QrPermissionView[] }>('/field/qr-permissions?mine=1&status=ALL&limit=20');
      setReq(latestFor(r.items, { kind, code, faultId }));
    } catch {
      // Çekim yok: son bilinen durum kalır.
    }
  }, [services.api, kind, code, faultId]);

  useEffect(() => {
    if (online) void refresh();
  }, [online, refresh]);
  useEffect(() => {
    if (req?.status !== 'PENDING' || !online) return;
    const h = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(h);
  }, [req?.status, online, refresh]);

  const send = async () => {
    if (!reason) return setError(t('needReason'));
    setBusy(true);
    setError(null);
    try {
      const r = await services.api.post<QrPermissionView>('/field/qr-permissions', { kind, code, ...(faultId ? { faultId } : {}), reason, note: note.trim() });
      setReq(r);
      setOpen(false);
    } catch (err) {
      setError(err instanceof ApiError && err.isNetwork ? tc('needsConnection') : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (req?.status === 'PENDING')
    return (
      <>
        <Banner tone="brand" text={t('pending')} testID={`${testID}-pending`} />
        <Button variant="ghost" small title={t('refresh')} onPress={() => void refresh()} />
      </>
    );
  if (req?.status === 'APPROVED' && req.usable)
    return (
      <>
        <Banner tone="success" text={t('approved')} testID={`${testID}-approved`} />
        <Button variant="success" title={t('startWithout')} onPress={() => onUse(req.id)} testID={`${testID}-use`} />
      </>
    );
  return (
    <>
      {req?.status === 'REJECTED' && <Banner tone="danger" text={req.decisionNote ? t('rejectedNote', { note: req.decisionNote }) : t('rejected')} testID={`${testID}-rejected`} />}
      {open ? (
        <>
          <P bold>{t('reasonTitle')}</P>
          <Segmented<QrPermissionReason> testID={`${testID}-reason`} value={reason} options={QR_PERMISSION_REASONS.map((r) => ({ value: r, label: t(`reason.${r}`) }))} onChange={setReason} />
          <Field label={t('note')} value={note} onChangeText={setNote} testID={`${testID}-note`} />
          {!online && <Banner tone="warning" text={tc('needsConnection')} />}
          {error && <Banner tone="danger" text={error} />}
          <Button title={t('send')} loading={busy} disabled={!online || !reason} disabledReason={online ? undefined : tc('needsConnection')} onPress={() => void send()} testID={`${testID}-send`} />
          <Button variant="ghost" small title={tc('cancel')} onPress={() => setOpen(false)} />
        </>
      ) : (
        <Button variant="secondary" title={t('ask')} onPress={() => setOpen(true)} testID={`${testID}-ask`} />
      )}
    </>
  );
}
