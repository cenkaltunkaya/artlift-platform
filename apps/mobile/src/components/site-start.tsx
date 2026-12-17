import type { FieldLocation } from '@artlift/shared';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { Button, Card, Field, P } from '../ui/kit';

export type StartArgs = { method: 'QR' | 'MANUAL'; qrSkipReason: string; location: FieldLocation | null; at: string };

/**
 * Sahada başlatma/varış bloğu (bakım, arıza, iş emri): QR'dan gelindiyse yöntem QR, yoksa kodla (QR zorunluysa
 * gerekçe istenir; yetki ve kural sunucuda denetlenir). Konum iş anında alınır; 15 sn'de gelmezse son 10 dk'daki konum.
 */
export function SiteStart({ title, method, qrRequired, locationRequired, onStart, testID }: { title: string; method: 'QR' | 'MANUAL'; qrRequired: boolean; locationRequired: boolean; onStart: (a: StartArgs) => Promise<void>; testID?: string }) {
  const { services } = useApp();
  const t = useTranslations('mobile.field');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [locText, setLocText] = useState<string | null>(null);
  const needReason = method === 'MANUAL' && qrRequired;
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
  return (
    <Card tone="brand" testID={testID}>
      <P small muted>{t('maintenance.startHint')}</P>
      {locationRequired && <P small muted>{t('location.required')}</P>}
      {needReason && <Field label={t('maintenance.qrSkipReason')} value={reason} onChangeText={setReason} />}
      {locText && <P small tone="brand">{locText}</P>}
      <Button title={title} loading={busy} disabled={needReason && reason.trim().length < 3} onPress={() => void start()} testID={testID ? `${testID}-go` : undefined} />
    </Card>
  );
}
