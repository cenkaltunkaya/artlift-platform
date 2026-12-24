import { codeFromQr } from '@artlift/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { sideHome } from '../../src/auth/gate';
import { openWeb } from '../../src/components/web-link';
import { usePackage } from '../../src/field/data';
import { Button, Empty, Screen } from '../../src/ui/kit';

/**
 * Asansör QR bağlantısı (`/q/<kod>`; mevcut etiketler değişmez). Teknisyende paketteki asansör çekimsiz açılır;
 * diğer durumlarda web sayfası açılır (müşteri tarafı aynı adresi kullanır).
 */
export default function QrLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { session, online } = useApp();
  const t = useTranslations('mobile.common');
  const p = usePackage();
  const side = session.status === 'signedIn' ? session.side : null;
  const [opened, setOpened] = useState(false);
  const home = side ? sideHome(side) : '/';
  useEffect(() => {
    if (!p.data || !side) return;
    const c = codeFromQr(code ?? '');
    const e = side === 'field' ? p.data.elevatorByCode(c) : undefined;
    if (e) return router.replace({ pathname: '/field/elevators/[id]', params: { id: e.id, method: 'QR', code: e.code } });
    // mobil-13: saha kişisinde listede olmayan asansör çekim varken sunucudan sorulur (web sayfasına atılmaz).
    if (side === 'field' && online) return router.replace({ pathname: '/field/remote-elevator', params: { code: c, method: 'QR' } });
    // mobil-08: web sayfası açılır ve ANA EKRANA dönülür. Doğrudan bağlantıyla açılışta geri gidilecek ekran yoktur;
    // `router.back()` kişiyi "Yükleniyor…" yazan boş ekranda bırakıyordu.
    setOpened(true);
    void Promise.resolve(openWeb(`/q/${encodeURIComponent(c)}`))
      .catch(() => undefined)
      .finally(() => router.replace(home as never));
  }, [p.data, code, side, home, online]);
  return (
    <Screen testID="qr-link">
      <Empty text={opened ? t('qrOpenedInWeb') : t('loading')} />
      {opened && <Button variant="secondary" title={t('home')} onPress={() => router.replace(home as never)} testID="qr-link-home" />}
    </Screen>
  );
}
