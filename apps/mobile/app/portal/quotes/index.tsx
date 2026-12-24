import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText, useLocale } from '../../../src/i18n';
import { day } from '../../../src/lib/time';
import { quoteMoney, sortQuotes, type PortalQuoteItem } from '../../../src/portal/quotes';
import { Badge, Banner, Card, Empty, ListScreen, P, Row } from '../../../src/ui/kit';

/** mobil-18 — müşteri: tekliflerim (cevap bekleyenler üstte). Web portalındaki listeyle aynı uç; çekim ister. */
export default function PortalQuotes() {
  const { services } = useApp();
  const t = useTranslations('portalQuotes');
  const ts = useTranslations('quotes.status');
  const tt = useTranslations('quotes.type');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const q = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => services.api.get<PortalQuoteItem[]>('/portal/quotes') });
  const rows = sortQuotes(q.data ?? []);
  return (
    <ListScreen
      testID="portal-quotes"
      refreshing={q.isFetching}
      onRefresh={() => void q.refetch()}
      header={
        <>
          <StatusBanners showPush={false} />
          {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
          {q.data && rows.length === 0 && <Empty text={t('emptyText')} />}
        </>
      }
      data={rows}
      keyExtractor={(r) => r.id}
      renderItem={(r) => (
        <Card onPress={() => router.push(`/portal/quotes/${r.id}`)} tone={r.canDecide ? 'brand' : undefined} testID={r.canDecide ? 'portal-quote-awaiting' : 'portal-quote'}>
          <Row wrap>
            <P bold>{r.displayNumber}</P>
            {r.canDecide ? null : <Badge label={ts.has(r.status as never) ? ts(r.status as never) : r.status} tone={r.status === 'APPROVED' ? 'success' : r.status === 'REJECTED' ? 'danger' : 'muted'} />}
          </Row>
          <P small>{r.title || (tt.has(r.type as never) ? tt(r.type as never) : r.type)}</P>
          <P small muted>{r.building?.name ?? r.customer.name}</P>
          {r.totals?.totalWithVat ? <P small bold>{quoteMoney(r.totals.totalWithVat, r.currency, locale)}</P> : null}
          {r.canDecide ? <P small tone="brand">{t('awaiting', { date: day(r.validUntil, locale) })}</P> : null}
        </Card>
      )}
    />
  );
}
