import { DECISION_BY_ROLES, DECISION_CHANNELS, normalizePhone } from '@artlift/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { openWeb } from '../../../src/components/web-link';
import { useErrorText } from '../../../src/i18n';
import type { PartRequestDetail } from '../../../src/office/types';
import { Badge, Banner, Button, Card, Empty, Field, H2, P, Row, Screen, Segmented } from '../../../src/ui/kit';

type Decision = 'APPROVED' | 'REJECTED';

/**
 * Acil parça talebi (Karar 4, ek istekler 1): ben bakıyorum → teklifi gönder (fiyat malzeme kartından) → müşteri adına
 * onay/ret. Kayıtsız parça fiyatlaması ve kalem düzenleme web'de. Ekranda fiyat gösterilmez.
 */
export default function PartRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { services, online } = useApp();
  const t = useTranslations('mobile.office');
  const tc = useTranslations('mobile.common');
  const ts = useTranslations('partRequests.status');
  const tu = useTranslations('stock.unit');
  const tch = useTranslations('quotes.channel');
  const trole = useTranslations('quotes.decisionByRole');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [channel, setChannel] = useState<(typeof DECISION_CHANNELS)[number] | null>(null);
  const [byName, setByName] = useState('');
  const [byRole, setByRole] = useState<(typeof DECISION_BY_ROLES)[number] | null>(null);
  const [phone, setPhone] = useState('');
  const q = useQuery({ queryKey: ['part-request', id], queryFn: () => services.api.get<PartRequestDetail>(`/fault-part-requests/${id}`) });
  const done = (text: string) => {
    setMsg({ tone: 'success', text });
    void qc.invalidateQueries({ queryKey: ['part-request', id] });
    void qc.invalidateQueries({ queryKey: ['office-parts'] });
  };
  const fail = (e: unknown) => setMsg({ tone: 'danger', text: errorText(e) });
  const claim = useMutation({ mutationFn: () => services.api.post(`/fault-part-requests/${id}/claim`, { force: false }), onSuccess: () => done(t('claim')), onError: fail });
  const send = useMutation({ mutationFn: () => services.api.post(`/fault-part-requests/${id}/send`, {}), onSuccess: () => done(t('quoteSent')), onError: fail });
  const decide = useMutation({
    mutationFn: (quoteId: string) =>
      services.api.post(`/quotes/${quoteId}/decision`, { decision, channel, note: '', byName: byName.trim(), byRole, phone: phone.trim() ? normalizePhone(phone) : null }),
    onSuccess: () => done(t('decisionSaved')),
    onError: fail,
  });
  const r = q.data;
  if (!r) return <Screen>{q.isError ? <Banner tone="danger" text={errorText(q.error)} /> : <Empty text={tc('loading')} />}</Screen>;
  const personRequired = channel === 'PHONE' || channel === 'IN_PERSON';
  const canDecide = !!decision && !!channel && (!personRequired || (byName.trim().length >= 2 && !!byRole));
  const unregistered = r.lines.some((l) => l.unregistered);
  return (
    <Screen refreshing={q.isFetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: r.fault.number }} />
      <Card tone={r.fault.trapped ? 'danger' : 'warning'}>
        <Row wrap>
          <P bold>{r.fault.number}</P>
          <Badge label={ts(r.status)} tone="warning" />
          <Badge label={t('waiting', { count: r.minutesWaiting })} />
        </Row>
        <P>{r.elevator.code} · {r.building.name}</P>
        <P small muted>{r.customer.name}</P>
        {r.note ? <P small>{r.note}</P> : null}
        <P small muted>{r.requestedBy.firstName} {r.requestedBy.lastName}{r.claimedBy ? ` · ${t('claimedBy', { name: `${r.claimedBy.firstName} ${r.claimedBy.lastName}` })}` : ''}</P>
      </Card>
      <Card>
        {r.lines.map((l) => (
          <Row key={l.id} style={{ justifyContent: 'space-between' }}>
            <P>{l.material ? `${l.material.code} · ${l.material.name}` : l.name}</P>
            <Row>
              {l.unregistered && <Badge tone="warning" label={t('unregistered')} />}
              <P bold>{l.quantity} {l.unit ? tu(l.unit) : ''}</P>
            </Row>
          </Row>
        ))}
      </Card>
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      {r.status === 'AWAITING_PRICE' && (
        <>
          {!r.claimedBy && <Button variant="secondary" title={t('claim')} disabled={!online} disabledReason={tc('needsConnection')} loading={claim.isPending} onPress={() => claim.mutate()} />}
          <P small muted>{t('sendQuoteHint')}</P>
          <Button title={t('sendQuote')} disabled={!online || unregistered} disabledReason={!online ? tc('needsConnection') : unregistered ? t('sendQuoteHint') : null} loading={send.isPending} onPress={() => send.mutate()} />
        </>
      )}
      {r.status === 'QUOTED' && r.quote && (
        <>
          <H2>{t('decision')}</H2>
          <P small muted>{t('decisionHint')}</P>
          <Segmented<Decision> value={decision} options={[{ value: 'APPROVED', label: t('approve'), tone: 'success' }, { value: 'REJECTED', label: t('reject'), tone: 'danger' }]} onChange={setDecision} />
          <P small bold>{t('channel')}</P>
          <Segmented value={channel} options={DECISION_CHANNELS.map((c) => ({ value: c, label: tch(c) }))} onChange={setChannel} />
          {personRequired && (
            <>
              <Field label={t('byName')} value={byName} onChangeText={setByName} />
              <Segmented value={byRole} options={DECISION_BY_ROLES.map((x) => ({ value: x, label: trole(x) }))} onChange={setByRole} />
              <Field label={t('phone')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
            </>
          )}
          <Button title={t('saveDecision')} variant={decision === 'REJECTED' ? 'danger' : 'success'} disabled={!canDecide || !online} disabledReason={!online ? tc('needsConnection') : null} loading={decide.isPending} onPress={() => decide.mutate(r.quote!.id)} />
        </>
      )}
      <Button variant="ghost" title={`${tc('openInWeb')} ↗`} onPress={() => void openWeb(`/part-requests/${id}`)} />
    </Screen>
  );
}
