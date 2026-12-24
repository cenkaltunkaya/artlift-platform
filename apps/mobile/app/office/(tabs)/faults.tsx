import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { FaultTargetBadge } from '../../../src/components/fault-target';
import type { OfficeFault } from '../../../src/office/types';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Card, Empty, ListScreen, P, Row } from '../../../src/ui/kit';
import { Avatar } from '../../../src/ui/avatar';

/** Açık arızalar (ofis): mahsur kalma ve atanmamışlar önde. Çekim ister. */
export default function OfficeFaults() {
  const { services } = useApp();
  const t = useTranslations('mobile');
  const tf = useTranslations('faults.status');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const q = useQuery({ queryKey: ['office-faults'], queryFn: () => services.api.get<{ items: OfficeFault[] }>('/faults?tab=open&limit=100') });
  const items = [...(q.data?.items ?? [])].sort((a, b) => Number(b.trapped) - Number(a.trapped) || Number(!!a.assignee) - Number(!!b.assignee));
  // mobil-17: 100 kayda kadar çıkan liste yalnız görünen satırlarıyla çizilir.
  return (
    <ListScreen
      testID="office-faults"
      refreshing={q.isFetching}
      onRefresh={() => void q.refetch()}
      header={
        <>
          <StatusBanners />
          {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
          {q.data && items.length === 0 && <Empty text={t('office.faultsEmpty')} />}
        </>
      }
      data={items}
      keyExtractor={(f) => f.id}
      renderItem={(f) => (
          <Card tone={f.trapped ? 'danger' : !f.assignee ? 'warning' : undefined} onPress={() => router.push(`/office/faults/${f.id}`)}>
            <Row wrap>
              <P bold>{f.number}</P>
              {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
              <Badge tone="brand" label={tf(f.status)} />
              {f.awaitingParts && <Badge tone="warning" label={t('field.awaitingParts')} />}
              <FaultTargetBadge f={{ ...f, arrivedAt: f.arrivedAt ?? null }} />
            </Row>
            <P small>
              {f.elevator.code} · {f.elevator.building.name}
            </P>
            <Row>
              {f.assignee && <Avatar user={f.assignee} size="sm" />}
              <View style={{ flex: 1 }}>
                <P small muted>
                  {f.assignee ? `${f.assignee.firstName} ${f.assignee.lastName}` : t('office.unassigned')} · {dateTime(f.createdAt, locale)}
                </P>
              </View>
            </Row>
          </Card>
      )}
    />
  );
}
