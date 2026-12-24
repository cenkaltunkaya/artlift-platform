import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { openWeb } from '../../../src/components/web-link';
import { useErrorText, useLocale } from '../../../src/i18n';
import { day } from '../../../src/lib/time';
import { awaitingCount, type PortalQuoteItem } from '../../../src/portal/quotes';
import type { PortalHome } from '../../../src/portal/types';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Card, Empty, H2, P, Row, Screen } from '../../../src/ui/kit';

/** Müşteri: asansörlerim (çalışma durumu, etiket, açık arızalar). Çekim ister. */
export default function PortalHomeScreen() {
  const { services, session } = useApp();
  const canAccount = session.status === 'signedIn' && session.me.permissions.includes('portal.account');
  const t = useTranslations('mobile.portal');
  const tr = useTranslations('faults.runState');
  const tl = useTranslations('inspections.labelStatus');
  const errorText = useErrorText();
  const { locale } = useLocale();
  // mobil-18: cevap bekleyen teklif / acil parça onayı uygulamanın içinde (en acil iş: asansörü bekletir).
  const canQuote = session.status === 'signedIn' && session.me.permissions.includes('portal.quote');
  const quotes = useQuery({ queryKey: ['portal', 'quotes'], enabled: canQuote, queryFn: () => services.api.get<PortalQuoteItem[]>('/portal/quotes') });
  const awaiting = awaitingCount(quotes.data);
  const q = useQuery({ queryKey: ['portal-home'], queryFn: () => services.api.get<PortalHome>('/portal/home') });
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => { void q.refetch(); if (canQuote) void quotes.refetch(); }} testID="portal-home">
      <StatusBanners />
      {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
      {!!q.data?.pendingApprovals && <Banner tone="brand" text={t('pendingApprovals', { count: q.data.pendingApprovals })} onPress={() => void openWeb('/portal/approvals')} />}
      {awaiting > 0 && <Banner tone="warning" text={t('quotes.awaitingBanner', { count: awaiting })} onPress={() => router.push('/portal/quotes')} testID="portal-quotes-awaiting" />}
      {q.data?.buildings.length === 0 && <Empty text={t('noElevators')} />}
      {canQuote && <Banner tone="brand" text={`${t('quotes.link')} ›`} onPress={() => router.push('/portal/quotes')} testID="portal-quotes-link" />}
      {canAccount && <Banner tone="brand" text={`${t('accountLink')} ›`} onPress={() => router.push('/portal/account')} testID="portal-account-link" />}
      {q.data?.buildings.map((b) => (
        <View key={b.id} style={{ gap: T.space.sm }}>
          <H2>{b.name}</H2>
          <P small muted>{[b.address, b.district, b.city].filter(Boolean).join(', ')}</P>
          {b.elevators.map((e) => (
            <Card key={e.id} onPress={() => router.push(`/portal/elevators/${e.id}`)} tone={e.openFaults.some((f) => f.trapped) ? 'danger' : e.runState !== 'WORKING' ? 'warning' : undefined}>
              <P bold>{e.name}</P>
              <Row wrap>
                <Badge label={tr(e.runState)} tone={e.runState === 'WORKING' ? 'success' : e.runState === 'NOT_WORKING' ? 'danger' : 'warning'} />
                {e.labelStatus && <Badge label={tl(e.labelStatus)} tone={e.labelStatus === 'VALID' ? 'success' : e.labelStatus === 'NONE' ? 'muted' : 'warning'} />}
                {e.openFaults.length > 0 && <Badge tone="warning" label={t('openFaults', { count: e.openFaults.length })} />}
              </Row>
              {e.lastMaintenanceAt ? <P small muted>{t('lastMaintenance', { date: day(e.lastMaintenanceAt, locale) })}</P> : null}
            </Card>
          ))}
        </View>
      ))}
      <P small muted>{t('webHint')}</P>
    </Screen>
  );
}
