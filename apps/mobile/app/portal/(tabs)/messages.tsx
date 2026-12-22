import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText } from '../../../src/i18n';
import { AnnouncementCard, type MyAnnouncement } from '../../../src/portal/announcement-card';
import { T } from '../../../src/ui/theme';
import { Banner, Empty, H2, P, Screen } from '../../../src/ui/kit';

/**
 * Mesajlar (22.12.2026, Cenk): firmanın duyuruları seviyeye göre renkli kartlarla. Dokununca okundu olur; bildirimden
 * `?announcement=<id>` ile gelinirse o duyuru vurgulanır ve okundu olur.
 */
export default function PortalMessagesScreen() {
  const { services } = useApp();
  const t = useTranslations('portalMessages');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const { announcement } = useLocalSearchParams<{ announcement?: string }>();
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
    <Screen refreshing={ann.isFetching} onRefresh={() => void ann.refetch()} testID="portal-messages">
      <StatusBanners />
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
