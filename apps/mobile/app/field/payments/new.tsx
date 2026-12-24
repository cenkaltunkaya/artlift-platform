import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { ApiError } from '../../../src/api/client';
import { useApp } from '../../../src/app-state';
import { DateField } from '../../../src/components/date-field';
import { collectPayment } from '../../../src/field/actions';
import { usePackage } from '../../../src/field/data';
import { balanceSide, buildPayment, emptyCollectDraft, fillBalanceText, moneyText, searchCustomers, type CollectDraft, type FieldCustomer } from '../../../src/field/payment';
import { useErrorText, useLocale } from '../../../src/i18n';
import { newClientId } from '../../../src/lib/ids';
import { dateTime } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, Field, P, Row, Screen, Segmented } from '../../../src/ui/kit';

const draftKey = (customerId: string) => `draft:payment:${customerId}`;

/**
 * Sahada "Tahsilat al" (web `field/payments/new` ile aynı form ve uç): cari, açık bakiye, tutar, "Bakiyenin tamamı",
 * Nakit/Çek, ödeyen adı, kaydet. Tutar metin olarak gider. Çekim yoksa (web gibi) kayıt telefonda bekler ve
 * `clientId` ile bir kez yazılır. Form taslağı telefonda saklanır. Yetki `payment.collect`; sunucu ayrıca denetler.
 */
export default function CollectScreen() {
  const params = useLocalSearchParams<{ customerId?: string; maintenanceId?: string; faultId?: string }>();
  const { services, session, online, flushNow } = useApp();
  const t = useTranslations('account.collect');
  const ta = useTranslations('account');
  const tm = useTranslations('mobile.field.mobileToday.payment');
  const tc = useTranslations('mobile.common');
  const { locale } = useLocale();
  const errorText = useErrorText();
  const p = usePackage();
  const pkg = p.data?.pkg ?? null;
  const allowed = session.status === 'signedIn' && session.me.permissions.includes('payment.collect');

  // Bakım/arızadan gelindiyse cari paketten bulunur (çekimsiz de); çekim varsa bakiye sunucudan tazelenir.
  const presetId = useMemo(() => {
    if (params.customerId) return params.customerId;
    const elevatorId = params.maintenanceId
      ? pkg?.maintenances.find((m) => m.id === params.maintenanceId)?.elevatorId
      : params.faultId
        ? pkg?.faults.find((f) => f.id === params.faultId)?.elevatorId
        : undefined;
    const e = elevatorId ? p.data?.elevator(elevatorId) : undefined;
    return e ? p.data?.building(e.buildingId)?.customerId : undefined;
  }, [params.customerId, params.maintenanceId, params.faultId, pkg, p.data]);

  const [picked, setPicked] = useState<FieldCustomer | null>(null);
  const [q, setQ] = useState('');
  const remote = useQuery({
    queryKey: ['field-customers', q.trim()],
    enabled: allowed && online,
    retry: false,
    queryFn: () => services.api.get<FieldCustomer[]>(`/payments/field-customers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`),
  });
  const local = pkg?.customers ?? [];
  const usingLocal = !online || remote.isError;
  const options = usingLocal ? searchCustomers(local, q) : (remote.data ?? []);
  const preset = presetId ? (local.find((c) => c.id === presetId) ?? null) : null;
  const fresh = useQuery({
    queryKey: ['collect-context', presetId],
    enabled: allowed && online && !!presetId && !picked,
    retry: false,
    queryFn: async () => {
      const r = await services.api.get<{ customer: { id: string; name: string }; balance: string }>(`/payments/collect-context?customerId=${presetId}`);
      return { ...r.customer, balance: r.balance } as FieldCustomer;
    },
  });
  const customer = picked ?? fresh.data ?? preset;

  const [d, setD] = useState<CollectDraft>(() => emptyCollectDraft(newClientId()));
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!customer || loadedFor.current === customer.id) return;
    const id = customer.id;
    void services.db.getMeta(draftKey(id)).then((raw) => {
      let saved: Partial<CollectDraft> = {};
      try {
        saved = raw ? (JSON.parse(raw) as Partial<CollectDraft>) : {};
      } catch {
        /* bozuk taslak yok sayılır */
      }
      setD({ ...emptyCollectDraft(newClientId()), ...saved });
      loadedFor.current = id;
    });
  }, [customer, services.db]);
  useEffect(() => {
    if (customer && loadedFor.current === customer.id) void services.db.setMeta(draftKey(customer.id), JSON.stringify(d));
  }, [d, customer, services.db]);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ queued: boolean; number?: string; sms?: boolean } | null>(null);
  const set = (patch: Partial<CollectDraft>) => setD((x) => ({ ...x, ...patch }));
  const errText = (k?: string) => (k ? errorText({ body: { messageKey: k } }) : null);

  if (!allowed) return <Screen><Empty text={tc('error')} /></Screen>;

  const submit = async () => {
    if (!customer) return;
    setError(null);
    const r = buildPayment(d, customer.id, { maintenanceId: params.maintenanceId, faultId: params.faultId });
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    setBusy(true);
    const label = tm('label', { name: customer.name });
    const queue = async () => {
      await collectPayment(services.outbox, r.body, label);
      void flushNow();
      setDone({ queued: true });
    };
    try {
      if (!online) await queue();
      else {
        const res = await services.api.post<{ number: string; receiptSmsSent?: boolean }>('/payments', r.body);
        setDone({ queued: false, number: res.number, sms: res.receiptSmsSent });
      }
      await services.db.setMeta(draftKey(customer.id), null);
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) {
        // Çekim yolda kesildi: aynı clientId ile kuyruğa (sunucu ikinci kez yazmaz).
        await queue();
        await services.db.setMeta(draftKey(customer.id), null);
      } else if (e instanceof ApiError && e.body.fields) {
        setErrors(Object.fromEntries(Object.entries(e.body.fields).map(([k, val]) => [k.replace(/^cheque\./, ''), val])));
      } else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <Screen testID="collect-done">
        <Card tone={done.queued ? 'warning' : 'brand'}>
          <P bold>{done.queued ? t('queued') : done.number ? t('saved', { number: done.number }) : tm('savedShort')}</P>
          {!done.queued && done.sms !== undefined && <P small muted>{done.sms ? t('smsSent') : t('smsNotSent')}</P>}
        </Card>
        <Button
          variant="secondary"
          title={tm('another')}
          onPress={() => {
            setDone(null);
            setPicked(null);
            loadedFor.current = null;
            setD(emptyCollectDraft(newClientId()));
          }}
        />
        <Button title={t('back')} onPress={() => router.back()} />
      </Screen>
    );

  const side = customer ? balanceSide(customer.balance) : 'zero';
  const fill = customer ? fillBalanceText(customer.balance, locale) : null;
  return (
    <Screen testID="collect-screen">
      {!customer ? (
        <>
          {usingLocal && <Banner tone="warning" text={tm('offlineCustomers', { time: pkg?.balanceAsOf ? dateTime(pkg.balanceAsOf, locale) : '—' })} />}
          <Field label={t('customer')} placeholder={t('searchCustomer')} value={q} onChangeText={setQ} testID="collect-search" />
          {options.length === 0 && !remote.isLoading && (
            <Card>
              <P bold>{t('noCustomer')}</P>
              <P small muted>{t('noCustomerText')}</P>
            </Card>
          )}
          <View style={{ gap: T.space.sm }}>
            {options.map((c) => (
              <Card key={c.id} onPress={() => setPicked(c)} testID={`collect-customer-${c.id}`}>
                <Row style={{ justifyContent: 'space-between' }} wrap>
                  <View style={{ flex: 1 }}>
                    <P bold numberOfLines={2}>{c.name}</P>
                  </View>
                  <BalanceBadge value={c.balance} locale={locale} sideText={(s) => ta(`side.${s}`)} />
                </Row>
              </Card>
            ))}
          </View>
        </>
      ) : (
        <>
          <Card tone="brand">
            <P bold>{customer.name}</P>
            <P small muted>{t('balance')}</P>
            <Row wrap>
              <P bold tone={side === 'debit' ? 'danger' : side === 'credit' ? 'success' : undefined}>{moneyText(customer.balance, locale)}</P>
              {side !== 'zero' && <P small muted>{ta(`side.${side}`)}</P>}
            </Row>
            {(!presetId || picked) && <Button small variant="ghost" title={t('change')} onPress={() => setPicked(null)} testID="collect-change" />}
          </Card>
          <Field
            label={t('amount')}
            placeholder="0,00"
            keyboardType="decimal-pad"
            value={d.amount}
            onChangeText={(amount) => set({ amount })}
            error={errText(errors.amount)}
            style={{ fontSize: T.font.xl, fontWeight: '700' }}
            testID="collect-amount"
          />
          {fill && !d.amount && <Button small variant="ghost" title={t('fillBalance', { amount: moneyText(customer.balance, locale) })} onPress={() => set({ amount: fill })} testID="collect-fill" />}
          <View style={{ gap: T.space.xs }}>
            <P small bold>{t('method')}</P>
            <Segmented
              testID="collect-method"
              value={d.method}
              options={(['CASH', 'CHEQUE'] as const).map((m) => ({ value: m, label: ta(`method.${m}`) }))}
              onChange={(method) => set({ method })}
            />
          </View>
          <Field label={t('payerName')} value={d.payerName} onChangeText={(payerName) => set({ payerName })} autoComplete="name" error={errText(errors.payerName)} testID="collect-payer" />
          {d.method === 'CHEQUE' && (
            <Card>
              <Field label={ta('cheque.no')} value={d.chequeNo} keyboardType="number-pad" onChangeText={(chequeNo) => set({ chequeNo })} error={errText(errors.chequeNo)} />
              <DateField label={ta('cheque.dueOn')} value={d.dueOn} onChange={(dueOn) => set({ dueOn })} error={errText(errors.dueOn)} testID="collect-due-on" />
              <Field label={ta('cheque.bank')} value={d.bank} onChangeText={(bank) => set({ bank })} />
            </Card>
          )}
          {!online && <Banner tone="warning" text={tc('offline')} />}
          {error && <Banner tone="danger" text={error} />}
          <Button title={t('submit')} loading={busy} onPress={() => void submit()} testID="collect-submit" />
        </>
      )}
    </Screen>
  );
}

function BalanceBadge({ value, locale, sideText }: { value: string | null; locale: string; sideText: (s: 'debit' | 'credit') => string }) {
  const s = balanceSide(value);
  return <Badge tone={s === 'debit' ? 'danger' : s === 'credit' ? 'success' : 'muted'} label={`${moneyText(value ?? '0.00', locale)}${s === 'zero' ? '' : ` ${sideText(s)}`}`} />;
}
