import type { FieldLocation } from '@artlift/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { Banner, Button, Card, Field, P } from '../ui/kit';

export type StartArgs = { method: 'QR' | 'MANUAL'; qrSkipReason: string; location: FieldLocation | null; at: string };

/**
 * Sahada başlatma/varış bloğu (bakım, arıza): QR'dan gelindiyse yöntem QR, yoksa kodla. "QR zorunlu" açıkken kodla
 * başlatma `maintenance.skip_qr` yetkisi + gerekçe ister (docs/01 Aşama 3; web saha akışıyla aynı). Yetkisi olmayana
 * gerekçe kutusu GÖSTERİLMEZ (sunucu zaten reddeder); onun yerine "QR okut" yolu ve ofisi arama bilgisi verilir.
 * Kural sunucuda denetlenir. Konum iş anında alınır; 15 sn'de gelmezse son 10 dk'daki konum.
 */
export function SiteStart({ title, method, qrRequired, locationRequired, canSkipQr, onStart, testID }: { title: string; method: 'QR' | 'MANUAL'; qrRequired: boolean; locationRequired: boolean; canSkipQr: boolean; onStart: (a: StartArgs) => Promise<void>; testID?: string }) {
  const { services } = useApp();
  const t = useTranslations('mobile.field');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [locText, setLocText] = useState<string | null>(null);
  const needReason = method === 'MANUAL' && qrRequired;
  const qrOnly = needReason && !canSkipQr;
  const start = async () => {
    setBusy(true);
    try {
      const atMs = Date.now();
      const location = await services.location.forAction(atMs);
      setLocText(
        !location
          ? t('location.none')
          : location.source === 'PREVIOUS'
            ? t('location.previous', { count: Math.max(0, Math.round((atMs - new Date(location.capturedAt ?? atMs).getTime()) / 60_000)) })
            : t('location.live'),
      );
      await onStart({ method, qrSkipReason: needReason ? reason.trim() : '', location, at: new Date(atMs).toISOString() });
    } finally {
      setBusy(false);
    }
  };
  const scan = <Button variant={qrOnly ? 'primary' : 'secondary'} title={t('start.scanQr')} onPress={() => router.push('/field/scan')} testID={testID ? `${testID}-scan` : undefined} />;
  return (
    <Card tone="brand" testID={testID}>
      <P small muted>{t('maintenance.startHint')}</P>
      {locationRequired && <P small muted>{t('location.required')}</P>}
      {qrOnly ? (
        <>
          <Banner tone="warning" text={t('start.qrOnly')} testID={testID ? `${testID}-qr-only` : undefined} />
          {scan}
        </>
      ) : (
        <>
          {needReason && <Field label={t('maintenance.qrSkipReason')} hint={t('start.reasonHint')} value={reason} onChangeText={setReason} testID={testID ? `${testID}-reason` : undefined} />}
          {locText && <P small tone="brand">{locText}</P>}
          <Button title={title} loading={busy} disabled={needReason && reason.trim().length < 3} onPress={() => void start()} testID={testID ? `${testID}-go` : undefined} />
          {needReason && scan}
        </>
      )}
    </Card>
  );
}
