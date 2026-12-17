import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { openWeb } from '../../../src/components/web-link';
import { T } from '../../../src/ui/theme';
import { Button, Card, Empty, Field, H2, P, Row, Screen } from '../../../src/ui/kit';

type ElevatorHit = { id: string; code: string; name: string; building: { id: string; name: string; address: string | null; district: string | null; latitude: number | null; longitude: number | null; customer: { name: string } } };
type CustomerHit = { id: string; name: string; phone: string | null; contactName: string | null };

/** Asansör / bina / cari arama: kart özeti + arama tuşu + yol tarifi; ayrıntı web'de. */
export default function OfficeSearch() {
  const { services, session } = useApp();
  const t = useTranslations('mobile');
  const [q, setQ] = useState('');
  const term = q.trim();
  const perms = new Set(session.status === 'signedIn' ? session.me.permissions : []);
  const el = useQuery({
    queryKey: ['search-el', term],
    queryFn: () => services.api.get<{ items: ElevatorHit[] }>(`/elevators?limit=20&q=${encodeURIComponent(term)}`),
    enabled: term.length >= 2 && perms.has('elevator.read'),
  });
  const cu = useQuery({
    queryKey: ['search-cu', term],
    queryFn: () => services.api.get<{ items: CustomerHit[] }>(`/customers?limit=10&q=${encodeURIComponent(term)}`),
    enabled: term.length >= 2 && perms.has('customer.read'),
  });
  const none = term.length >= 2 && el.data?.items.length === 0 && (cu.data?.items.length ?? 0) === 0;
  return (
    <Screen>
      <Field label={t('office.search')} value={q} onChangeText={setQ} hint={t('office.searchHint')} autoCorrect={false} />
      {none && <Empty text={t('office.noResults')} />}
      {!!el.data?.items.length && <H2>{t('office.elevators')}</H2>}
      <View style={{ gap: T.space.sm }}>
        {el.data?.items.map((e) => (
          <Card key={e.id}>
            <P bold>{e.code} · {e.name}</P>
            <P small>{e.building.name} · {e.building.customer.name}</P>
            <P small muted>{[e.building.address, e.building.district].filter(Boolean).join(', ')}</P>
            <Row wrap>
              {e.building.latitude != null && e.building.longitude != null && (
                <Button small variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${e.building.latitude},${e.building.longitude}`)} />
              )}
              <Button small variant="ghost" title={`${t('common.openInWeb')} ↗`} onPress={() => void openWeb(`/elevators/${e.id}`)} />
            </Row>
          </Card>
        ))}
      </View>
      {!!cu.data?.items.length && <H2>{t('office.customers')}</H2>}
      <View style={{ gap: T.space.sm }}>
        {cu.data?.items.map((c) => (
          <Card key={c.id}>
            <P bold>{c.name}</P>
            {c.contactName ? <P small>{c.contactName}</P> : null}
            <Row wrap>
              {c.phone ? <Button small variant="secondary" title={`${t('common.call')} ${c.phone}`} onPress={() => void Linking.openURL(`tel:${c.phone}`)} /> : null}
              <Button small variant="ghost" title={`${t('common.openInWeb')} ↗`} onPress={() => void openWeb(`/customers/${c.id}`)} />
            </Row>
          </Card>
        ))}
      </View>
    </Screen>
  );
}
