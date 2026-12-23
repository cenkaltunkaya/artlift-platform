import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import { AnnouncementCard, type MyAnnouncement } from '../../../src/portal/announcement-card';
import type { MyConversation } from '../../../src/portal/conversations';
import { Avatar } from '../../../src/ui/avatar';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, H2, P, Row, Screen } from '../../../src/ui/kit';

/**
 * Mesajlar (22.12.2026, Cenk): firmanın duyuruları seviyeye göre renkli kartlarla. Dokununca okundu olur; bildirimden
 * `?announcement=<id>` ile gelinirse o duyuru vurgulanır ve okundu olur. Üstte kişinin kendi konuşmaları ve "Yeni mesaj"
 * (portal.message); bildirimden `?conversation=<id>` ile gelinirse konuşma açılır.
 */
export default function PortalMessagesScreen() {
  const { services, session } = useApp();
  const t = useTranslations('portalMessages');
  const { locale } = useLocale();
  const messaging = session.status === 'signedIn' && session.me.permissions.includes('portal.message');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const { announcement, conversation } = useLocalSearchParams<{ announcement?: string; conversation?: string }>();
  const convs = useQuery({ queryKey: ['portal-conversations'], queryFn: () => services.api.get<{ items: MyConversation[]; unread: number }>('/portal/conversations'), enabled: messaging });
  useEffect(() => {
    if (conversation) router.push(`/portal/messages/${conversation}`);
  }, [conversation]);
  const ann = useQuery({ queryKey: ['portal-announcements'], queryFn: () => services.api.get<{ items: MyAnnouncement[]; unread: number }>('/portal/announcements') });
  const read = useMutation({
    mutationFn: (id: string) => services.api.post(`/portal/announcements/${id}/read`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['portal-announcements'] });
      void qc.invalidateQueries({ queryKey: ['portal-inbox'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
  useEffect(() => {
    const a = ann.data?.items.find((x) => x.id === announcement);
    if (a && !a.readAt) read.mutate(a.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announcement, ann.data]);
  return (
    <Screen refreshing={ann.isFetching || convs.isFetching} onRefresh={() => void Promise.all([ann.refetch(), messaging ? convs.refetch() : null])} testID="portal-messages">
      <StatusBanners />
      {messaging && (
        <View style={{ gap: T.space.sm }}>
          <H2 right={<Button small title={`+ ${t('newMessage')}`} onPress={() => router.push('/portal/messages/new')} testID="portal-new-message" />}>{t('conversations')}</H2>
          {convs.isError && <Banner tone="danger" text={errorText(convs.error)} />}
          {!!convs.data?.unread && <P small muted>{t('conversationsUnread', { count: convs.data.unread })}</P>}
          {convs.data?.items.length === 0 && <Empty text={t('noConversationsHint')} />}
          {convs.data?.items.map((c) => (
            <Card key={c.id} onPress={() => router.push(`/portal/messages/${c.id}`)} tone={c.unread ? 'brand' : undefined} testID="portal-conversation">
              <Row wrap>
                <P bold>{c.subject}</P>
                {c.unread && <Badge label={t('newReply')} tone="danger" />}
                {c.status === 'RESOLVED' && <Badge label={t('resolved')} tone="success" />}
              </Row>
              {c.lastMessage && (
                <P small muted numberOfLines={2}>
                  {`${c.lastMessage.side === 'STAFF' ? t('companyPrefix') : t('youPrefix')} ${c.lastMessage.body}`}
                </P>
              )}
              <Row>
                {c.technician ? <Avatar user={c.technician} size="sm" /> : null}
                <View style={{ flex: 1 }}>
                  <P small muted>{[t(`to.${c.recipient}`) + (c.technician ? ` (${c.technician.name})` : ''), c.building?.name, dateTime(c.lastMessageAt, locale)].filter(Boolean).join(' · ')}</P>
                </View>
              </Row>
            </Card>
          ))}
        </View>
      )}
      <H2>{t('announcements')}</H2>
      {ann.isError && <Banner tone="danger" text={errorText(ann.error)} />}
      {!!ann.data?.unread && <P small muted>{t('unread', { count: ann.data.unread })}</P>}
      {ann.data?.items.length === 0 && <Empty text={t('noAnnouncements')} />}
      <View style={{ gap: T.space.sm }}>
        {ann.data?.items.map((a) => (
          <AnnouncementCard key={a.id} a={a} highlight={a.id === announcement} onPress={a.readAt ? undefined : () => read.mutate(a.id)} />
        ))}
      </View>
    </Screen>
  );
}
