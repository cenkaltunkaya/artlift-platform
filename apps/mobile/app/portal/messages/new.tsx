import { CONVERSATION_RECIPIENTS, type ConversationRecipient } from '@artlift/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { useErrorText } from '../../../src/i18n';
import type { ConversationOptions, MyConversation } from '../../../src/portal/conversations';
import { Avatar } from '../../../src/ui/avatar';
import { T } from '../../../src/ui/theme';
import { Banner, Button, Card, Field, H2, Loading, P, Row, Screen } from '../../../src/ui/kit';

/**
 * Yeni mesaj (22.12.2026, Cenk): kime (Yönetim / İdari işler / Teknik-usta), bina (birden çoksa), usta (binasına bakan),
 * konu, mesaj. Web portalıyla aynı kurallar; dosya eki bu turda yok.
 */
export default function NewMessageScreen() {
  const { services } = useApp();
  const t = useTranslations('portalMessages.new');
  const tm = useTranslations('portalMessages');
  const te = useTranslations('errors');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const opt = useQuery({ queryKey: ['portal-conversation-options'], queryFn: () => services.api.get<ConversationOptions>('/portal/conversations/options') });
  const [recipient, setRecipient] = useState<ConversationRecipient | null>(null);
  const [buildingId, setBuildingId] = useState<string | null>(null);
  const [technicianId, setTechnicianId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [tried, setTried] = useState(false);
  const buildings = opt.data?.buildings ?? [];
  const building = buildings.length === 1 ? buildings[0]! : buildings.find((b) => b.id === buildingId);
  const techs = building?.technicians ?? [];
  const tech = techs.length === 1 ? techs[0]!.id : technicianId;
  const missing = !recipient || (buildings.length > 1 && !buildingId) || (recipient === 'TECHNICIAN' && !tech) || !subject.trim() || !body.trim();
  const send = useMutation({
    mutationFn: () =>
      services.api.post<MyConversation>('/portal/conversations', {
        recipient,
        subject: subject.trim(),
        body: body.trim(),
        ...(building ? { buildingId: building.id } : {}),
        ...(recipient === 'TECHNICIAN' ? { technicianId: tech } : {}),
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['portal-conversations'] });
      router.replace(`/portal/messages/${c.id}`);
    },
  });
  if (opt.isLoading) return <Loading />;
  return (
    <Screen testID="portal-new-message-screen">
      {opt.isError && <Banner tone="danger" text={errorText(opt.error)} />}
      <P small muted>{t('description')}</P>
      <H2>{t('to')}</H2>
      <View style={{ gap: T.space.sm }}>
        {CONVERSATION_RECIPIENTS.map((r) => (
          <Card key={r} onPress={() => setRecipient(r)} tone={recipient === r ? 'brand' : undefined} testID={`recipient-${r}`}>
            <P bold>{`${recipient === r ? '● ' : '○ '}${tm(`to.${r}`)}`}</P>
            <P small muted>{t(`hint.${r}`)}</P>
          </Card>
        ))}
      </View>
      {tried && !recipient && <P small tone="danger">{t('pickRecipient')}</P>}
      {buildings.length > 1 && (
        <View style={{ gap: T.space.sm }}>
          <H2>{t('building')}</H2>
          {buildings.map((b) => (
            <Card key={b.id} onPress={() => (setBuildingId(b.id), setTechnicianId(null))} tone={buildingId === b.id ? 'brand' : undefined}>
              <P bold={buildingId === b.id}>{`${buildingId === b.id ? '● ' : '○ '}${b.name}`}</P>
            </Card>
          ))}
          {tried && !buildingId && <P small tone="danger">{te('required')}</P>}
        </View>
      )}
      {recipient === 'TECHNICIAN' && building && !techs.length && <Banner tone="warning" text={t('noTechnician')} />}
      {recipient === 'TECHNICIAN' && techs.length === 1 && (
        <Row>
          <Avatar user={techs[0]!} size="md" />
          <View style={{ flex: 1 }}>
            <P small muted>{t('technicianOne', { name: techs[0]!.name })}</P>
          </View>
        </Row>
      )}
      {recipient === 'TECHNICIAN' && techs.length > 1 && (
        <View style={{ gap: T.space.sm }}>
          <H2>{t('technician')}</H2>
          {techs.map((u) => (
            <Card key={u.id} onPress={() => setTechnicianId(u.id)} tone={technicianId === u.id ? 'brand' : undefined}>
              <Row>
                <Avatar user={u} size="md" />
                <P>{`${technicianId === u.id ? '● ' : '○ '}${u.name}`}</P>
              </Row>
            </Card>
          ))}
        </View>
      )}
      <Field label={t('subject')} value={subject} onChangeText={setSubject} maxLength={120} placeholder={t('subjectPlaceholder')} error={tried && !subject.trim() ? te('required') : null} testID="message-subject" />
      <Field label={t('body')} value={body} onChangeText={setBody} maxLength={2000} multiline hint={t('bodyHint')} error={tried && !body.trim() ? te('required') : null} testID="message-body" />
      {send.isError && <Banner tone="danger" text={errorText(send.error)} />}
      <Button
        title={t('send')}
        loading={send.isPending}
        disabled={recipient === 'TECHNICIAN' && !!building && !techs.length}
        onPress={() => {
          setTried(true);
          if (!missing) send.mutate();
        }}
        testID="message-send"
      />
    </Screen>
  );
}
