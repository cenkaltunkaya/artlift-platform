import { useMutation, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, P, Row, Screen } from '../../../src/ui/kit';

type PoolFault = { id: string; number: string; trapped: boolean; description: string; createdAt: string; elevator: { code: string; name: string; building: { name: string; district: string | null } } };

/** Havuzdaki arızalar: çekim ister (aynı anda iki kişi alamasın diye üstlenme sunucuda tek işlemle). */
export default function Pool() {
  const { services, online, syncNow } = useApp();
  const t = useTranslations('mobile');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['faults-mine'], queryFn: () => services.api.get<{ pool: PoolFault[] }>('/faults/mine'), enabled: online });
  const claim = useMutation({
    mutationFn: (id: string) => services.api.post(`/faults/${id}/claim`),
    onSuccess: async (_d, id) => {
      await syncNow();
      router.replace(`/field/faults/${id}`);
    },
    onError: (e) => setErr(errorText(e)),
  });
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <StatusBanners showPush={false} />
      <P small muted>{t('field.poolHint')}</P>
      {/* Çekim yokken havuz boş görünmesin: neden boş olduğu yazılır (üstlenme çekim ister; docs/01 B.4). */}
      {!online && !q.data && <Empty text={t('field.fault.claimOffline')} />}
      {err && <Banner tone="danger" text={err} />}
      {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
      {q.data?.pool.length === 0 && <Empty text={t('field.empty')} />}
      <View style={{ gap: T.space.sm }}>
        {q.data?.pool.map((f) => (
          <Card key={f.id} tone={f.trapped ? 'danger' : undefined}>
            <Row wrap>
              <P bold>{f.number}</P>
              {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
            </Row>
            <P small>
              {f.elevator.code} · {f.elevator.building.name} {f.elevator.building.district ? `(${f.elevator.building.district})` : ''}
            </P>
            {f.description ? <P small muted numberOfLines={3}>{f.description}</P> : null}
            <P small muted>{dateTime(f.createdAt, locale)}</P>
            <Button title={t('field.fault.claim')} disabled={!online} disabledReason={t('field.fault.claimOffline')} loading={claim.isPending && claim.variables === f.id} onPress={() => claim.mutate(f.id)} />
          </Card>
        ))}
      </View>
    </Screen>
  );
}
