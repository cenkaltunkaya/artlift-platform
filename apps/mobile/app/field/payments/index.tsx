import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { cashState, sortCash, waitingPayments, type CashPayment, type MyCash } from '../../../src/field/cash';
import { moneyText } from '../../../src/field/payment';
import { useErrorText, useLocale } from '../../../src/i18n';
import { day } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, H2, ListScreen, P, Row } from '../../../src/ui/kit';

/**
 * mobil-21 — "Kasam": üstümdeki para, ofise teslim edilmemiş tutar ve aldığım tahsilatlar (makbuz numarasıyla).
 * Web saha ekranıyla aynı uç (`GET /payments/mine`, yetki `payment.collect`); para sunucuda hesaplanır, çekim ister.
 */
export default function MyCashScreen() {
  const { services, online, outboxTick } = useApp();
  const t = useTranslations('account.field');
  const ta = useTranslations('account');
  const tm = useTranslations('mobile.field.cash');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const q = useQuery({ queryKey: ['payments', 'mine'], queryFn: () => services.api.get<MyCash>('/payments/mine') });
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    void services.outbox.list().then((rows) => setWaiting(waitingPayments(rows)));
    // Bekleyen tahsilat gönderildiyse kasa da değişmiştir.
    if (online) void q.refetch();
  }, [services, outboxTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = q.data;
  const rows = sortCash(m?.payments ?? []);
  return (
    <ListScreen<CashPayment>
      testID="my-cash"
      refreshing={q.isFetching}
      onRefresh={() => void q.refetch()}
      header={
        <>
          <StatusBanners showPush={false} />
          {!m && !online && <Banner tone="warning" text={tm('offline')} testID="my-cash-offline" />}
          {q.isError && online && <Banner tone="danger" text={errorText(q.error)} />}
          {m && (
            <Row gap={T.space.sm} style={{ alignItems: 'stretch' }}>
              <View style={{ flex: 1 }}>
                <Card testID="my-cash-balance">
                  <P small muted>{t('myCash')}</P>
                  <H2>{moneyText(m.account.balance, locale)}</H2>
                </Card>
              </View>
              <View style={{ flex: 1 }}>
                <Card tone={m.undelivered.count ? 'warning' : undefined} testID="my-cash-undelivered">
                  <P small muted>{t('undelivered', { count: m.undelivered.count })}</P>
                  <H2>{moneyText(m.undelivered.total, locale)}</H2>
                </Card>
              </View>
            </Row>
          )}
          {m && m.undelivered.count > 0 && <P small muted>{tm('handoverHint')}</P>}
          {waiting > 0 && <Banner tone="brand" text={tm('waiting', { count: waiting })} onPress={() => router.push('/field/outbox')} testID="my-cash-waiting" />}
          <Button title={t('collect')} onPress={() => router.push('/field/payments/new')} testID="my-cash-collect" />
          {m && <H2>{t('listTitle')}</H2>}
          {m && rows.length === 0 && <Empty text={t('empty')} />}
        </>
      }
      data={rows}
      keyExtractor={(p) => p.id}
      renderItem={(p) => {
        const st = cashState(p);
        return (
          <Card testID="my-cash-row">
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <P bold numberOfLines={1}>{p.customer.name}</P>
                <P small muted>{`${p.number} · ${day(p.paidOn, locale)} · ${ta.has(`method.${p.method}` as never) ? ta(`method.${p.method}` as never) : p.method}`}</P>
              </View>
              <P bold>{moneyText(p.amount, locale)}</P>
            </Row>
            <Row>
              <Badge label={st === 'REVERSED' ? ta('reversedBadge') : st === 'HANDED_OVER' ? t('handedOver') : t('notHandedOver')} tone={st === 'REVERSED' ? 'danger' : st === 'HANDED_OVER' ? 'success' : 'warning'} />
            </Row>
          </Card>
        );
      }}
    />
  );
}
