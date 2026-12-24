import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { openWeb } from '../../../src/components/web-link';
import { API_URL } from '../../../src/config';
import { confirmThen } from '../../../src/field/fault-ui';
import { useErrorText, useLocale } from '../../../src/i18n';
import { dateTime, day } from '../../../src/lib/time';
import { isZero, quoteMoney, type PortalQuote } from '../../../src/portal/quotes';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Divider, Empty, Field, H2, P, Row, Screen } from '../../../src/ui/kit';

/**
 * mobil-18 — müşteri teklifi inceler, onaylar ya da reddeder (web portalıyla aynı uçlar ve aynı onay metni; kural ve
 * yetki sunucuda, iç maliyet bu yanıtta yok). PDF, yalnız bu teklifi açan 5 dakikalık adresle telefonun
 * tarayıcı penceresinde açılır; yeniden giriş istenmez.
 */
export default function PortalQuoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { services, online } = useApp();
  const t = useTranslations('portalQuotes');
  const tm = useTranslations('mobile.portal.quotes');
  const tc = useTranslations('mobile.common');
  const ts = useTranslations('quotes.status');
  const tt = useTranslations('quotes.type');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const qc = useQueryClient();
  const key = ['portal', 'quote', id];
  const q = useQuery({ queryKey: key, retry: false, queryFn: () => services.api.get<PortalQuote>(`/portal/quotes/${id}`) });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const x = q.data;
  if (!x)
    return (
      <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
        {q.isLoading ? <P small muted>{tc('loading')}</P> : <Empty text={q.isError ? errorText(q.error) : t('notFound')} />}
      </Screen>
    );
  const money = (v: string | null | undefined) => quoteMoney(v, x.currency, locale);

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'reject');
    setError(null);
    try {
      const next = approve ? await services.api.post<PortalQuote>(`/portal/quotes/${id}/approve`) : await services.api.post<PortalQuote>(`/portal/quotes/${id}/reject`, { reason: reason.trim() });
      qc.setQueryData(key, next);
      void qc.invalidateQueries({ queryKey: ['portal', 'quotes'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      setRejecting(false);
      if (Platform.OS !== 'web') Alert.alert(x.displayNumber, approve ? tm('approvedAlert') : tm('rejectedAlert'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const openPdf = async () => {
    setBusy('pdf');
    setError(null);
    try {
      const { path } = await services.api.post<{ path: string }>(`/portal/quotes/${id}/pdf-link`);
      await openWeb(`${API_URL}${path}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()} testID="portal-quote">
      <Stack.Screen options={{ title: x.displayNumber }} />
      <Card>
        <Row wrap>
          <P bold>{x.title || (tt.has(x.type as never) ? tt(x.type as never) : x.type)}</P>
          <Badge label={ts.has(x.status as never) ? ts(x.status as never) : x.status} tone={x.status === 'APPROVED' ? 'success' : x.status === 'REJECTED' ? 'danger' : 'brand'} />
        </Row>
        <P small muted>{x.building?.name ?? x.customer.name}</P>
      </Card>
      {x.canDecide && <Banner tone="brand" text={t('decideInfo', { date: day(x.validUntil, locale) })} />}
      {x.decision && <Banner tone={x.status === 'REJECTED' ? 'warning' : 'success'} text={`${x.status === 'REJECTED' ? t('rejectedState', { date: dateTime(x.decision.decidedAt, locale) }) : t('approvedState', { date: dateTime(x.decision.decidedAt, locale) })}${x.decision.note ? `\n${x.decision.note}` : ''}`} />}
      {x.status === 'EXPIRED' && <Banner tone="warning" text={t('expired')} />}

      <H2>{tm('lines')}</H2>
      <Card>
        {x.lines.map((l, i) => (
          <View key={l.id} style={{ gap: T.space.xs }}>
            {i > 0 && <Divider />}
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <P bold>{l.name}</P>
                {l.description ? <P small muted>{l.description}</P> : null}
                {l.elevator ? <P small muted>{`${l.elevator.code} · ${l.elevator.name}`}</P> : null}
                <P small muted>{tm('qty', { quantity: String(l.quantity), price: money(l.unitPrice) })}</P>
              </View>
              <P bold>{money(l.amount)}</P>
            </Row>
          </View>
        ))}
      </Card>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}><P small muted>{tm('subtotal')}</P><P small>{money(x.totals.subtotal)}</P></Row>
        {!isZero(x.totals.generalDiscount) && <Row style={{ justifyContent: 'space-between' }}><P small muted>{tm('discount')}</P><P small>{`− ${money(x.totals.generalDiscount)}`}</P></Row>}
        {!isZero(x.totals.vat) && <Row style={{ justifyContent: 'space-between' }}><P small muted>{tm('vat')}</P><P small>{money(x.totals.vat)}</P></Row>}
        <Divider />
        <Row style={{ justifyContent: 'space-between' }}><P bold>{tm('total')}</P><P bold>{money(x.totals.totalWithVat)}</P></Row>
      </Card>
      {(x.note || x.terms) && (
        <Card>
          {x.note ? <P small>{x.note}</P> : null}
          {x.terms ? (
            <>
              <P small bold>{t('terms')}</P>
              <P small muted>{x.terms}</P>
            </>
          ) : null}
        </Card>
      )}
      <Button variant="ghost" title={tm('openPdf')} loading={busy === 'pdf'} disabled={!online || !!busy} onPress={() => void openPdf()} testID="portal-quote-pdf" />

      {error && <Banner tone="danger" text={error} testID="portal-quote-error" />}
      {x.canDecide && !rejecting && (
        <Row gap={T.space.sm}>
          <Button flex variant="secondary" title={t('reject')} disabled={!online || !!busy} onPress={() => setRejecting(true)} testID="portal-quote-reject" />
          <Button
            flex
            title={t('approve')}
            loading={busy === 'approve'}
            disabled={!online}
            testID="portal-quote-approve"
            onPress={() => confirmThen(t('approveTitle'), t('approveText', { number: x.displayNumber }), t('approveConfirm'), t('back'), () => void decide(true))}
          />
        </Row>
      )}
      {x.canDecide && rejecting && (
        <Card tone="warning">
          <P bold>{t('rejectTitle')}</P>
          <P small muted>{t('rejectText')}</P>
          <Field label={t('reason')} multiline maxLength={1000} value={reason} onChangeText={setReason} testID="portal-quote-reason" />
          <Row gap={T.space.sm}>
            <Button flex variant="secondary" title={t('back')} disabled={!!busy} onPress={() => setRejecting(false)} />
            <Button flex variant="danger" title={t('rejectConfirm')} loading={busy === 'reject'} onPress={() => void decide(false)} testID="portal-quote-reject-confirm" />
          </Row>
        </Card>
      )}
      {x.canDecide && !online && <P small muted>{tc('needsConnection')}</P>}
    </Screen>
  );
}
