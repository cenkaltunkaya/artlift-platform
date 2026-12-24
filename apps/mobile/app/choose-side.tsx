import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { I18nManager, Pressable } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../src/app-state';
import { afterSidePick, sideHome } from '../src/auth/gate';
import { availableSides, type Side } from '../src/auth/session';
import { Card, H1, P, Screen } from '../src/ui/kit';
import { useColors } from '../src/ui/theme';

/** Hem personel hem müşteri rolü (veya saha + ofis) olan kişi tarafı seçer; seçim yalnız ekranı belirler (M.2). */
export default function ChooseSide() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.side');
  const tc = useTranslations('mobile.common');
  const c = useColors();
  const [busy, setBusy] = useState(false);
  if (session.status !== 'signedIn') return null;
  const sides = availableSides(session.me);
  const shown = sides.length ? sides : (['field'] as Side[]);
  const current = session.side;
  const hint: Record<Side, string> = { field: t('fieldHint'), office: t('officeHint'), portal: t('portalHint') };

  /** Seçilen tarafın ana ekranına hemen geçilir; alttaki eski tarafın ekranları kapatılır (geri ile eski tarafa dönülmesin). */
  const pick = async (s: Side) => {
    const to = afterSidePick(s, shown);
    if (!to || busy) return;
    setBusy(true);
    try {
      await services.session.setSide(s);
      if (router.canDismiss()) router.dismissAll();
      router.replace(to as never);
    } finally {
      setBusy(false);
    }
  };

  /** Geri: yalnız "Ben > Ekranları değiştir" ile gelindiyse (taraf zaten seçili); ilk seçimde dönülecek ekran yok. */
  const back = () => (router.canGoBack() ? router.back() : current ? router.replace(sideHome(current) as never) : undefined);

  return (
    <Screen edges={['top', 'bottom']}>
      {current ? (
        <Pressable
          testID="side-back"
          accessibilityRole="button"
          accessibilityLabel={tc('back')}
          hitSlop={4}
          onPress={back}
          style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', marginStart: -8, opacity: pressed ? 0.6 : 1 })}
        >
          <Ionicons name={I18nManager.isRTL ? 'chevron-forward' : 'chevron-back'} size={28} color={c.ink} />
        </Pressable>
      ) : null}
      <H1>{t('title')}</H1>
      <P muted small>{t('subtitle')}</P>
      {shown.map((s) => (
        <Card key={s} onPress={() => void pick(s)} tone={current === s ? 'brand' : undefined} testID={`side-${s}`}>
          <P bold>{t(s)}</P>
          <P small muted>{hint[s]}</P>
        </Card>
      ))}
    </Screen>
  );
}
