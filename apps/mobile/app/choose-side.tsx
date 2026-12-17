import { useTranslations } from 'use-intl';
import { useApp } from '../src/app-state';
import { availableSides, type Side } from '../src/auth/session';
import { Card, H1, P, Screen } from '../src/ui/kit';

/** Hem personel hem müşteri rolü (veya saha + ofis) olan kişi tarafı seçer; seçim yalnız ekranı belirler (M.2). */
export default function ChooseSide() {
  const { services, session } = useApp();
  const t = useTranslations('mobile.side');
  if (session.status !== 'signedIn') return null;
  const sides = availableSides(session.me);
  const hint: Record<Side, string> = { field: t('fieldHint'), office: t('officeHint'), portal: t('portalHint') };
  return (
    <Screen edges={['top', 'bottom']}>
      <H1>{t('title')}</H1>
      <P muted small>{t('subtitle')}</P>
      {(sides.length ? sides : (['field'] as Side[])).map((s) => (
        <Card key={s} onPress={() => void services.session.setSide(s)} tone={session.side === s ? 'brand' : undefined} testID={`side-${s}`}>
          <P bold>{t(s)}</P>
          <P small muted>{hint[s]}</P>
        </Card>
      ))}
    </Screen>
  );
}
