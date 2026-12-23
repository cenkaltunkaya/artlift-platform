import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { openWeb } from '../../src/components/web-link';
import { moneyText } from '../../src/field/payment';
import { useErrorText, useLocale } from '../../src/i18n';
import { day } from '../../src/lib/time';
import type { PortalAccountHome, PortalStatement } from '../../src/portal/types';
import { T } from '../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, H2, P, Row, Screen } from '../../src/ui/kit';

/**
 * Hesabım (22.12.2026): ödeme hatırlatması bildirimine dokununca açılır. Carinin bakiyesi ve son hareketleri (müşteri
 * görünümü; iç not ve maliyet yok). Ödeme ve ekstre PDF'i web'in portal sayfasında (Karar 4: uzun işler tarayıcıda).
 */
export default function PortalAccountScreen() {
  const { services } = useApp();
  const t = useTranslations('mobile.portal.account');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const home = useQuery({ queryKey: ['portal-account'], queryFn: () => services.api.get<PortalAccountHome>('/portal/account') });
  const first = home.data?.customers[0] ?? null;
  const statement = useQuery({
    queryKey: ['portal-statement', first?.id],
    queryFn: () => services.api.get<PortalStatement>(`/portal/account/${first!.id}/statement`),
    enabled: !!first,
  });
  const rows = (statement.data?.rows ?? []).slice(-15).reverse();
  return (
    <Screen refreshing={home.isFetching || statement.isFetching} onRefresh={() => void Promise.all([home.refetch(), statement.refetch()])} testID="portal-account">
      {home.isError && <Banner tone="danger" text={errorText(home.error)} />}
      {home.data && home.data.customers.length === 0 && <Empty text={t('none')} />}
      {home.data?.customers.map((c) => {
        const owes = Number(c.balance) > 0;
        return (
          <Card key={c.id} tone={owes ? 'warning' : undefined} testID="portal-account-balance">
            <P bold>{c.name}</P>
            <Row wrap>
              <P bold tone={owes ? 'warning' : 'success'}>{moneyText(c.balance ?? '0', locale)}</P>
              <Badge label={owes ? t('owes') : t('clear')} tone={owes ? 'warning' : 'success'} />
            </Row>
            {c.payer && owes ? <Button title={`${t('pay')} ↗`} onPress={() => void openWeb('/portal/account')} /> : null}
          </Card>
        );
      })}
      {first && (
        <View style={{ gap: T.space.sm }}>
          <H2>{t('movements')}</H2>
          {statement.isError && <Banner tone="danger" text={errorText(statement.error)} />}
          {statement.data && rows.length === 0 && <Empty text={tc('none')} />}
          {rows.map((r) => (
            <Card key={r.id}>
              <Row wrap>
                <P bold>{r.description || r.number || t('movement')}</P>
              </Row>
              <P small muted>{[day(r.date, locale), r.invoiceNo ? t('invoice', { no: r.invoiceNo }) : null].filter(Boolean).join(' · ')}</P>
              <P small tone={r.debit ? 'warning' : 'success'}>{r.debit ? `+ ${moneyText(r.debit, locale)}` : `− ${moneyText(r.credit ?? '0', locale)}`}</P>
            </Card>
          ))}
        </View>
      )}
      <Button variant="ghost" title={`${t('openStatement')} ↗`} onPress={() => void openWeb('/portal/account')} />
    </Screen>
  );
}
