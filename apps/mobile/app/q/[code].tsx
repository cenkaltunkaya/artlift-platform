import { codeFromQr } from '@artlift/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { openWeb } from '../../src/components/web-link';
import { usePackage } from '../../src/field/data';
import { Empty, Screen } from '../../src/ui/kit';

/**
 * Asansör QR bağlantısı (`/q/<kod>`; mevcut etiketler değişmez). Teknisyende paketteki asansör çekimsiz açılır;
 * diğer durumlarda web sayfası açılır (müşteri tarafı aynı adresi kullanır).
 */
export default function QrLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { session } = useApp();
  const t = useTranslations('mobile.common');
  const p = usePackage();
  const side = session.status === 'signedIn' ? session.side : null;
  useEffect(() => {
    if (!p.data) return;
    const c = codeFromQr(code ?? '');
    const e = side === 'field' ? p.data.elevatorByCode(c) : undefined;
    if (e) router.replace({ pathname: '/field/elevators/[id]', params: { id: e.id, method: 'QR', code: e.code } });
    else {
      void openWeb(`/q/${encodeURIComponent(c)}`);
      router.back();
    }
  }, [p.data, code, side]);
  return (
    <Screen>
      <Empty text={t('loading')} />
    </Screen>
  );
}
