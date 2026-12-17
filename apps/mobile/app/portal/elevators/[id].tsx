import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { openWeb } from '../../../src/components/web-link';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime, day } from '../../../src/lib/time';
import type { PortalElevatorDetail } from '../../../src/portal/types';
import { Badge, Banner, Button, Card, Empty, H2, P, Row, Screen } from '../../../src/ui/kit';

/** Asansör ayrıntısı: arızalar (alındı / ekip yolda / sahada / kapandı), bakım geçmişi; PDF'ler web'de. */
export default function PortalElevator() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { services } = useApp();
  const t = useTranslations('mobile.portal');
  const tc = useTranslations('mobile.common');
  const tr = useTranslations('faults.runState');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const q = useQuery({ queryKey: ['portal-elevator', id], queryFn: () => services.api.get<PortalElevatorDetail>(`/portal/elevators/${id}`) });
  const e = q.data;
  if (!e) return <Screen>{q.isError ? <Banner tone="danger" text={errorText(q.error)} /> : <Empty text={tc('loading')} />}</Screen>;
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: e.name }} />
      <Card>
        <P bold>{e.building.name} · {e.name}</P>
        <P small muted>{[e.building.address, e.building.district, e.building.city].filter(Boolean).join(', ')}</P>
        <Badge label={tr(e.runState)} tone={e.runState === 'WORKING' ? 'success' : 'warning'} />
        {e.inspectionAppointment ? <P small>{day(e.inspectionAppointment.plannedOn, locale)} {e.inspectionAppointment.timeWindow}</P> : null}
      </Card>
      <H2>{t('faults')}</H2>
      {e.faults.length === 0 && <Empty text={tc('none')} />}
      {e.faults.map((f) => (
        <Card key={f.id} tone={f.trapped ? 'danger' : undefined}>
          <Row wrap>
            <P bold>{f.number}</P>
            <Badge label={t(`faultStatus.${f.status}`)} tone={f.status === 'RESOLVED' ? 'success' : f.status === 'CANCELLED' ? 'muted' : 'warning'} />
          </Row>
          {f.description ? <P small>{f.description}</P> : null}
          <P small muted>{dateTime(f.createdAt, locale)}</P>
        </Card>
      ))}
      <H2>{t('maintenances')}</H2>
      {e.maintenances.length === 0 && <Empty text={tc('none')} />}
      {e.maintenances.map((m) => (
        <Card key={m.id}>
          <P>{m.number ?? m.period} · {day(m.completedAt, locale)}</P>
        </Card>
      ))}
      <Button variant="ghost" title={`${tc('openInWeb')} ↗`} onPress={() => void openWeb(`/portal/elevators/${id}`)} />
    </Screen>
  );
}
