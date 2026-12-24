import { permissionDenied } from '../lib/permission';
import { OpenSettingsButton } from './permission-prompts';
import type { BuildingLocationRefType, FieldLocation, QrPermissionKind } from '@artlift/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { buildingLocationPath, saveBuildingLocation } from '../field/actions';
import { useOutbox } from '../field/data';
import { FirstLocationModal, type FirstLocationFix } from './first-location';
import { QrPermissionBlock } from './qr-permission';
import { Banner, Button, Card, Field, P } from '../ui/kit';

export type StartArgs = { method: 'QR' | 'MANUAL'; qrSkipReason: string; location: FieldLocation | null; at: string; qrPermissionId?: string };

/**
 * Sahada başlatma/varış bloğu (bakım, arıza): QR'dan gelindiyse yöntem QR, yoksa kodla. "QR zorunlu" açıkken kodla
 * başlatma `maintenance.skip_qr` yetkisi + gerekçe ister (docs/01 Aşama 3; web saha akışıyla aynı). Yetkisi olmayana
 * gerekçe kutusu GÖSTERİLMEZ (sunucu zaten reddeder); onun yerine "QR okut" yolu ve ofisi arama bilgisi verilir.
 * Kural sunucuda denetlenir. Konum iş anında alınır; 15 sn'de gelmezse son 10 dk'daki konum.
 *
 * 19.12.2026 — ilk işlemde konum kaydı: "Konum zorunlu" açıkken (`askLocation`) paketteki binanın konumu yoksa ve
 * kuyrukta o bina için bekleyen/gönderilmiş konum kaydı yoksa önce kapatılamayan pencere açılır. Kaydedilince konum
 * kaydı kuyruğa başlatmadan ÖNCE girer, ardından aynı konumla başlatma yapılır (çekimsizde de sırayla gider).
 *
 * 19.12.2026 (yalnız bakım kullanır, arıza etkilenmez): `onScan` verilirse "QR okut" QR sekmesine gitmek yerine onu
 * çağırır (bakım ekranındaki kamera). `autoStart` verilirse ve gerekçe gerekmiyorsa (QR ile gelindi) blok açılır açılmaz
 * bir kez başlatır; ikinci "Başlat" dokunuşu kalkar.
 */
export function SiteStart({
  title,
  method,
  qrRequired,
  locationRequired,
  canSkipQr,
  onStart,
  testID,
  building,
  askLocation = locationRequired,
  locationRef,
  onScan,
  autoStart,
  qrPermission,
}: {
  title: string;
  method: 'QR' | 'MANUAL';
  qrRequired: boolean;
  locationRequired: boolean;
  canSkipQr: boolean;
  onStart: (a: StartArgs) => Promise<void>;
  testID?: string;
  building?: { id: string; name: string; latitude: number | null; longitude: number | null };
  askLocation?: boolean;
  locationRef?: { type: BuildingLocationRefType; id?: string };
  onScan?: () => void;
  autoStart?: boolean;
  /** Ar-Ge tur 6 kalanları: QR okunmuyorsa ofisten izin (yalnız QR zorunlu + atlama yetkisi yokken görünür). */
  qrPermission?: { kind: QrPermissionKind; code: string; faultId?: string };
}) {
  const { services } = useApp();
  const outbox = useOutbox();
  const [locating, setLocating] = useState(false);
  const needsBuildingLocation =
    askLocation &&
    !!building &&
    !!locationRef &&
    (building.latitude === null || building.longitude === null) &&
    !(outbox.data ?? []).some((o) => o.path === buildingLocationPath(building.id) && o.status !== 'UNPROCESSED');
  const t = useTranslations('mobile.field');
  const tl = useTranslations('firstLocation');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [locText, setLocText] = useState<string | null>(null);
  // mobil-11: konum izin yüzünden alınamadıysa sebep ve "Ayarları aç" gösterilir.
  const [locDenied, setLocDenied] = useState(false);
  const needReason = method === 'MANUAL' && qrRequired;
  const qrOnly = needReason && !canSkipQr;
  // Ofis izniyle başlatma: izin kimliği konum penceresinden sonra da korunur.
  const permission = useRef<string | undefined>(undefined);
  const extra = () => (permission.current ? { method: 'MANUAL' as const, qrSkipReason: '', qrPermissionId: permission.current } : null);
  const start = async (permissionId?: string) => {
    permission.current = permissionId;
    if (needsBuildingLocation) {
      setLocating(true);
      return;
    }
    setBusy(true);
    try {
      const atMs = Date.now();
      const location = await services.location.forAction(atMs);
      setLocDenied(!location && permissionDenied('location'));
      setLocText(
        !location
          ? t('location.none')
          : location.source === 'PREVIOUS'
            ? t('location.previous', { count: Math.max(0, Math.round((atMs - new Date(location.capturedAt ?? atMs).getTime()) / 60_000)) })
            : t('location.live'),
      );
      await onStart({ method, qrSkipReason: needReason ? reason.trim() : '', location, at: new Date(atMs).toISOString(), ...extra() });
    } finally {
      setBusy(false);
    }
  };
  const saveLocation = async (fix: FirstLocationFix) => {
    const at = new Date().toISOString();
    await saveBuildingLocation(services.outbox, { buildingId: building!.id, label: `${building!.name} · ${title}`, location: fix, at, ref: locationRef! });
    setLocating(false);
    setLocText(fix.source === 'PREVIOUS' ? t('location.previous', { count: Math.max(0, Math.round((Date.now() - new Date(fix.capturedAt ?? at).getTime()) / 60_000)) }) : t('location.live'));
    setBusy(true);
    try {
      await onStart({ method, qrSkipReason: needReason ? reason.trim() : '', location: fix, at, ...extra() });
    } finally {
      setBusy(false);
    }
  };
  const autoDone = useRef(false);
  useEffect(() => {
    if (!autoStart || needReason || autoDone.current) return;
    autoDone.current = true;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yalnız ilk açılışta bir kez
  }, [autoStart, needReason]);
  const scan = <Button variant={qrOnly ? 'primary' : 'secondary'} title={t('start.scanQr')} onPress={onScan ?? (() => router.push('/field/scan'))} testID={testID ? `${testID}-scan` : undefined} />;
  return (
    <Card tone="brand" testID={testID}>
      {building && (
        <FirstLocationModal visible={locating} buildingName={building.name} onSave={saveLocation} onCancel={() => {
          setLocating(false);
          setLocText(tl('cancelled'));
        }} />
      )}
      <P small muted>{t('maintenance.startHint')}</P>
      {locationRequired && <P small muted>{t('location.required')}</P>}
      {qrOnly ? (
        <>
          <Banner tone="warning" text={t('start.qrOnly')} testID={testID ? `${testID}-qr-only` : undefined} />
          {scan}
          {qrPermission && <QrPermissionBlock kind={qrPermission.kind} code={qrPermission.code} faultId={qrPermission.faultId} onUse={(id) => void start(id)} />}
          {locText && <P small tone="brand">{locText}</P>}
          {locDenied && <LocationDenied />}
        </>
      ) : (
        <>
          {needReason && <Field label={t('maintenance.qrSkipReason')} hint={t('start.reasonHint')} value={reason} onChangeText={setReason} testID={testID ? `${testID}-reason` : undefined} />}
          {locText && <P small tone="brand">{locText}</P>}
          {locDenied && <LocationDenied />}
          <Button title={title} loading={busy} disabled={needReason && reason.trim().length < 3} onPress={() => void start()} testID={testID ? `${testID}-go` : undefined} />
          {needReason && scan}
        </>
      )}
    </Card>
  );
}

function LocationDenied() {
  const t = useTranslations('mobile.permissionDenied');
  return (
    <>
      <P small tone="danger">{t('locationText')}</P>
      <OpenSettingsButton testID="location-settings" />
    </>
  );
}
