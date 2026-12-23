import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { openWeb } from '../../../src/components/web-link';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import type { OfficeFault, StaffRef } from '../../../src/office/types';
import { Avatar } from '../../../src/ui/avatar';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, Field, H2, P, Row, Screen } from '../../../src/ui/kit';

/** Ofis arıza ayrıntısı: ata (fault.assign), yöneticiyi/bildireni ara; diğer işler web'de. */
export default function OfficeFaultDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { services, session, online } = useApp();
  const t = useTranslations('mobile');
  const tf = useTranslations('faults.status');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [who, setWho] = useState('');
  const canAssign = session.status === 'signedIn' && session.me.permissions.includes('fault.assign');
  const q = useQuery({ queryKey: ['office-fault', id], queryFn: () => services.api.get<OfficeFault>(`/faults/${id}`) });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => services.api.get<StaffRef[]>('/elevators/staff-options'), enabled: canAssign, staleTime: 60_000 });
  const assign = useMutation({
    mutationFn: (userId: string) => services.api.post(`/faults/${id}/assign`, { userId }),
    onSuccess: () => {
      setMsg({ tone: 'success', text: t('office.assigned') });
      void qc.invalidateQueries({ queryKey: ['office-fault', id] });
      void qc.invalidateQueries({ queryKey: ['office-faults'] });
    },
    onError: (e) => setMsg({ tone: 'danger', text: errorText(e) }),
  });
  const f = q.data;
  if (!f) return <Screen>{q.isError ? <Banner tone="danger" text={errorText(q.error)} /> : <Empty text={t('common.loading')} />}</Screen>;
  const b = f.elevator.building;
  const digits = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').slice(-10);
  // Bildiren ile bina yöneticisi aynı kişiyse tek "Ara" düğmesi.
  const sameCaller = !!f.reporterPhone && digits(f.reporterPhone) === digits(b.managerPhone);
  const q2 = who.trim().toLocaleLowerCase(locale);
  const people = (staff.data ?? []).filter((s) => !q2 || `${s.firstName} ${s.lastName}`.toLocaleLowerCase(locale).includes(q2));
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: f.number }} />
      <Card tone={f.trapped ? 'danger' : undefined}>
        <Row wrap>
          <P bold>{f.number}</P>
          {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
          <Badge tone="brand" label={tf(f.status)} />
        </Row>
        <P>{f.elevator.code} · {b.name}</P>
        <P small muted>{[b.address, b.district, b.city].filter(Boolean).join(', ')}</P>
        {f.description ? <P>{f.description}</P> : null}
        <P small muted>{dateTime(f.createdAt, locale)}</P>
        {f.assignee ? (
          <Row>
            <Avatar user={f.assignee} size="sm" />
            <P small>{`${f.assignee.firstName} ${f.assignee.lastName}`}</P>
          </Row>
        ) : (
          <P small>{t('office.unassigned')}</P>
        )}
        <Row wrap>
          {f.reporterPhone ? <Button small variant="secondary" title={`${t('common.call')} ${f.reporterName}`} onPress={() => void Linking.openURL(`tel:${f.reporterPhone}`)} /> : null}
          {b.managerPhone && !sameCaller ? <Button small variant="secondary" title={`${t('common.call')} ${b.managerName ?? ''}`} onPress={() => void Linking.openURL(`tel:${b.managerPhone}`)} /> : null}
        </Row>
      </Card>
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      {canAssign && (f.status === 'OPEN' || f.status === 'ASSIGNED') && (
        <>
          <H2>{t('office.assignTo')}</H2>
          <Field label={t('office.assignSearch')} value={who} onChangeText={setWho} autoCorrect={false} testID="assign-search" />
          <View style={{ gap: T.space.sm }}>
            {people.map((s) => (
              <Row key={s.id}>
                <Avatar user={s} size="lg" />
                <Button
                  flex
                  small
                  variant={f.assignee?.id === s.id ? 'primary' : 'secondary'}
                  title={`${s.firstName} ${s.lastName}`}
                  disabled={!online || f.assignee?.id === s.id}
                  disabledReason={!online ? t('common.needsConnection') : null}
                  loading={assign.isPending && assign.variables === s.id}
                  onPress={() => assign.mutate(s.id)}
                />
              </Row>
            ))}
          </View>
        </>
      )}
      <Button variant="ghost" title={`${t('common.openInWeb')} ↗`} onPress={() => void openWeb(`/faults/${id}`)} />
    </Screen>
  );
}
