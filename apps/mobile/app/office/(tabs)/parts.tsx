import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText } from '../../../src/i18n';
import type { PartRequestListItem } from '../../../src/office/types';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Card, Empty, H2, P, Row, Screen } from '../../../src/ui/kit';

/** Acil parça talepleri: fiyat bekleyen + müşteri onayı bekleyen + onaylanan. */
export default function OfficeParts() {
  const { services } = useApp();
  const t = useTranslations('mobile.office');
  const ts = useTranslations('partRequests.status');
  const errorText = useErrorText();
  const q = useQuery({ queryKey: ['office-parts'], queryFn: () => services.api.get<{ items: PartRequestListItem[] }>('/fault-part-requests?view=open&limit=100') });
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <StatusBanners />
      <H2>{t('parts')}</H2>
      {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
      {q.data?.items.length === 0 && <Empty text={t('partsEmpty')} />}
      <View style={{ gap: T.space.sm }}>
        {q.data?.items.map((r) => (
          <Card key={r.id} tone={r.fault.trapped || r.late ? 'danger' : r.status === 'AWAITING_PRICE' ? 'warning' : undefined} onPress={() => router.push(`/office/part-requests/${r.id}`)}>
            <Row wrap>
              <P bold>{r.fault.number}</P>
              <Badge label={ts(r.status)} tone={r.status === 'APPROVED' ? 'success' : 'warning'} />
              {r.unregisteredCount > 0 && <Badge label={t('unregistered')} tone="warning" />}
            </Row>
            <P small>{r.elevator.code} · {r.building.name}</P>
            <P small muted>{t('waiting', { count: r.minutesWaiting })}{r.claimedBy ? ` · ${t('claimedBy', { name: `${r.claimedBy.firstName} ${r.claimedBy.lastName}` })}` : ''}</P>
          </Card>
        ))}
      </View>
    </Screen>
  );
}
