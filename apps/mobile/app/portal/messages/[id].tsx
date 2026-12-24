import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '../../../src/ui/text';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import type { MyConversationDetail } from '../../../src/portal/conversations';
import { Avatar } from '../../../src/ui/avatar';
import { T, useColors } from '../../../src/ui/theme';
import { Badge, Banner, Button, Field, Loading, P, Row, Screen } from '../../../src/ui/kit';

/** Konuşma (22.12.2026): kendi mesajları sağda, firmanınkiler solda; çözülmüş konuşmaya yazınca yeniden açılır. */
export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { services } = useApp();
  const t = useTranslations('portalMessages');
  const tc = useTranslations('conversations');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const c = useColors();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const q = useQuery({ queryKey: ['portal-conversation', id], queryFn: () => services.api.get<MyConversationDetail>(`/portal/conversations/${id}`) });
  useEffect(() => {
    if (q.data) {
      void qc.invalidateQueries({ queryKey: ['portal-inbox'] });
      void qc.invalidateQueries({ queryKey: ['portal-conversations'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }, [q.data?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  const reply = useMutation({
    mutationFn: () => services.api.post(`/portal/conversations/${id}/messages`, { body: body.trim() }),
    onSuccess: () => {
      setBody('');
      void q.refetch();
      void qc.invalidateQueries({ queryKey: ['portal-conversations'] });
    },
  });
  if (q.isLoading) return <Loading />;
  const d = q.data;
  return (
    <Screen
      refreshing={q.isFetching}
      onRefresh={() => void q.refetch()}
      testID="portal-conversation-screen"
      // mobil-19: son mesajda açılır, gönderince yeni mesaja iner; cevap kutusu altta sabit (klavyenin üstünde).
      stickToEnd={d?.messages.length ?? 0}
      footer={
        d ? (
          <>
            {reply.isError && <Banner tone="danger" text={errorText(reply.error)} />}
            <Row gap={T.space.sm} style={{ alignItems: 'flex-end' }}>
              <View style={{ flex: 1 }}>
                <Field label={tc('replyPlaceholder')} value={body} onChangeText={setBody} multiline maxLength={2000} testID="conversation-reply" />
              </View>
              <Button title={tc('send')} loading={reply.isPending} disabled={!body.trim()} onPress={() => reply.mutate()} testID="conversation-send" />
            </Row>
          </>
        ) : undefined
      }
    >
      <Stack.Screen options={{ title: d?.subject ?? t('title') }} />
      {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
      {d && (
        <>
          <Row>
            {d.technician ? <Avatar user={d.technician} size="md" /> : null}
            <View style={{ flex: 1 }}>
              <P small muted>{[d.number, t(`to.${d.recipient}`) + (d.technician ? ` (${d.technician.name})` : ''), d.building?.name].filter(Boolean).join(' · ')}</P>
            </View>
          </Row>
          {d.status === 'RESOLVED' && (
            <Row wrap>
              <Badge label={t('resolved')} tone="success" />
              <P small muted>{t('resolvedHint')}</P>
            </Row>
          )}
          <View style={{ gap: T.space.sm }}>
            {d.messages.map((m) => {
              const own = m.side === 'CUSTOMER';
              return (
                <View key={m.id} style={{ alignSelf: own ? 'flex-end' : 'flex-start', maxWidth: '85%', flexDirection: 'row', alignItems: 'flex-end', gap: T.space.sm }}>
                  {/* Personel yanıtında yazanın fotoğrafı (web portalıyla aynı; 23.12.2026). */}
                  {!own && m.authorPhotoUrl !== undefined ? <Avatar user={{ name: m.author, photoUrl: m.authorPhotoUrl }} size="sm" testID="message-avatar" /> : null}
                  <View style={{ flexShrink: 1, gap: 4 }}>
                    <Text style={{ color: c.muted, fontSize: T.font.xs, textAlign: own ? 'right' : 'left' }}>{`${m.mine ? tc('you') : m.author} · ${dateTime(m.createdAt, locale)}`}</Text>
                    <View style={{ backgroundColor: own ? c.brand : c.surface, borderColor: c.line, borderWidth: own ? 0 : 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 }}>
                      <Text style={{ color: own ? c.onBrand : c.ink, fontSize: T.font.md }}>{m.body}</Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </>
      )}
    </Screen>
  );
}
