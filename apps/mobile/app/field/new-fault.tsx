import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { ApiError } from '../../src/api/client';
import { useApp } from '../../src/app-state';
import { openFault } from '../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../src/field/data';
import { faultBody, faultFormReady, localNewFaults, notReachedOfficeWarning, officePhoneOf, pickElevators, queuedFaultBody, type NewFaultForm } from '../../src/field/new-fault';
import { formatPhone, telUrl } from '../../src/field/today';
import { newClientId } from '../../src/lib/ids';
import { useErrorText } from '../../src/i18n';
import { T } from '../../src/ui/theme';
import { Banner, Button, Card, Check, Empty, Field, H2, P, Row, Screen, Segmented } from '../../src/ui/kit';

/**
 * Teknisyen "Arıza aç" (saha taraması 19.12, 4/9): kısa form. Önce kendi asansörlerim; QR/asansör kartından gelindiyse o
 * asansör seçili. Arıza numarası sunucuda üretilir.
 *
 * 24.12.2026 (docs/01 B.4) — çekimsiz de açılır: kayıt `clientId` ile kuyruğa girer (aynı kimlikle ikinci istek yeni arıza
 * açmaz), "Bugün"de geçici satır olarak görünür ve numarası internet gelince verilir. Çekim varken doğrudan gönderilir;
 * yolda kesilirse AYNI kimlikle kuyruğa alınır. Mahsur arıza çekimsiz açılırsa ofis ve nöbetçi habersizdir: belirgin
 * uyarı + "Ofisi ara". Kapsam: çekimsiz açılan arızada yalnız AÇILIŞ kuyruğa girer; varış ve form, arıza sunucuya
 * gidip numarası verildikten sonra açılır (ekranda yazar).
 */
/** Çekim "var" görünürken doğrudan gönderim en çok bu kadar bekler; sonra kayıt kuyruğa alınır. */
const DIRECT_TIMEOUT_MS = 12_000;

export default function NewFaultScreen() {
  const { elevatorId: preset } = useLocalSearchParams<{ elevatorId?: string }>();
  const { services, session, online, syncNow, flushNow } = useApp();
  const t = useTranslations('mobile.field.mobileToday.fault');
  const tf = useTranslations('faults.form');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const p = usePackage();
  const ob = useOutbox();
  const v = p.data;
  const me = session.status === 'signedIn' ? session.me : null;
  const canAssign = !!me?.permissions.includes('fault.assign');
  const [f, setF] = useState<NewFaultForm>({ elevatorId: preset ?? '', description: '', trapped: false, working: false, selfAssign: true });
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  // Tekil kimlik form açıkken bir kez üretilir: doğrudan gönderim, yeniden deneme ve kuyruk hep aynı kimliği kullanır.
  const [clientId] = useState(() => newClientId());
  const [queued, setQueued] = useState<{ trapped: boolean } | null>(null);
  const set = (patch: Partial<NewFaultForm>) => setF((x) => ({ ...x, ...patch }));
  const list = useMemo(() => (v?.pkg ? pickElevators(v.pkg.elevators, v.building, q) : []), [v, q]);
  if (!me || !me.permissions.includes('fault.open')) return <Screen><Empty text={tc('error')} /></Screen>;

  const e = f.elevatorId ? v?.elevator(f.elevatorId) : undefined;
  const b = e ? v?.building(e.buildingId) : undefined;
  const open = (v?.pkg?.faults ?? []).filter((x) => x.elevatorId === f.elevatorId && x.status !== 'RESOLVED' && x.status !== 'CANCELLED');
  const tErr = (k?: string) => (k ? errorText({ body: { messageKey: k } }) : null);
  // Aynı asansör için telefonda bekleyen arıza kaydı (çift kayıt açılmasın).
  const waitingHere = localNewFaults(ob.data, v?.pkg ?? null).filter((x) => x.state === 'WAITING' && x.elevatorId === f.elevatorId);
  const phone = officePhoneOf(me.tenant);
  const callOffice = phone ? (
    <Button variant="danger" title={t('callOffice', { phone: formatPhone(phone) })} onPress={() => void Linking.openURL(telUrl(phone))} testID="new-fault-call-office" />
  ) : (
    <P small bold tone="danger">{t('callOfficeNoPhone')}</P>
  );

  const save = async () => {
    setBusy(true);
    setError(null);
    setFields({});
    const body = faultBody(f, { canAssign, myUserId: me.user.id });
    const occurredAt = new Date().toISOString();
    // Çekim yok (ya da yolda kesildi): arıza telefonda bekler, internet gelince aynı kimlikle gider.
    const queue = async () => {
      if (!(await services.outbox.get(clientId)))
        await openFault(services.outbox, { clientId, body, occurredAt, label: t('label', { code: e?.code ?? '' }) });
      void flushNow();
      setQueued({ trapped: body.trapped });
    };
    try {
      if (!online) return await queue();
      const r = await services.api.request<{ id: string; number: string; status: string }>('/faults', {
        method: 'POST',
        body: queuedFaultBody(body, clientId, occurredAt),
        timeoutMs: DIRECT_TIMEOUT_MS,
      });
      // Arıza telefona insin: arıza ekranı paketten okur.
      await syncNow();
      if (r.status === 'OPEN') router.replace('/field/faults');
      else router.replace({ pathname: '/field/faults/[id]', params: { id: r.id } });
    } catch (err) {
      if (err instanceof ApiError && err.body.fields) setFields(err.body.fields);
      // Sunucuya ulaşılamadı / sunucu hatası: istek ulaşmış olabilir; aynı kimlikle kuyruğa (ikinci arıza açılmaz).
      else if (err instanceof ApiError && (err.isNetwork || err.status >= 500 || err.status === 408 || err.status === 429)) await queue();
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (queued)
    return (
      <Screen testID="new-fault-queued">
        <Card tone={queued.trapped ? 'danger' : 'warning'}>
          <P bold>{t('queuedTitle')}</P>
          <P small>{t('queuedText')}</P>
          <P small muted>{t('queuedNext')}</P>
        </Card>
        {queued.trapped && (
          <>
            <Banner tone="danger" text={t('offlineTrapped')} testID="new-fault-not-reached" />
            {callOffice}
          </>
        )}
        {/* Yığındaki "Bugün"e geri dönülür (üstüne ikinci bir "Bugün" açılmaz). */}
        <Button title={t('backToday')} onPress={() => router.dismissTo('/field')} testID="new-fault-back-today" />
        <Button variant="ghost" title={t('seeOutbox')} onPress={() => router.replace('/field/outbox')} />
      </Screen>
    );

  return (
    <Screen testID="new-fault-screen">
      <P small muted>{t('hint')}</P>
      {!online && <Banner tone="warning" text={t('offlineInfo')} testID="new-fault-offline" />}

      <H2>{t('elevator')}</H2>
      {e ? (
        <Card tone="brand">
          <P bold>{elevatorTitle(e, b)}</P>
          <P small muted>{addressOf(b)}</P>
          <Button small variant="ghost" title={t('change')} onPress={() => set({ elevatorId: '' })} testID="new-fault-change" />
        </Card>
      ) : (
        <>
          <Field label={t('mine')} placeholder={t('search')} value={q} onChangeText={setQ} testID="new-fault-search" error={tErr(fields.elevatorId)} />
          {list.length === 0 && <Empty text={t('noMatch')} />}
          <View style={{ gap: T.space.sm }}>
            {list.map((x) => {
              const xb = v?.building(x.buildingId);
              return (
                <Card key={x.id} onPress={() => set({ elevatorId: x.id })} testID={`new-fault-pick-${x.code}`}>
                  <P bold>{elevatorTitle(x, xb)}</P>
                  <P small muted numberOfLines={1}>{addressOf(xb)}</P>
                </Card>
              );
            })}
          </View>
        </>
      )}

      {open.length > 0 && <Banner tone="warning" text={t('openWarning', { count: open.length, number: open[0]!.number })} onPress={() => router.push({ pathname: '/field/faults/[id]', params: { id: open[0]!.id } })} />}

      {waitingHere.length > 0 && <Banner tone="warning" text={t('queuedWarning')} onPress={() => router.push('/field/outbox')} testID="new-fault-queued-warning" />}

      <Field
        label={t('what')}
        placeholder={t('whatPlaceholder')}
        multiline
        value={f.description}
        onChangeText={(description) => set({ description })}
        error={tErr(fields.description)}
        testID="new-fault-description"
      />
      <Check label={tf('trapped')} value={f.trapped} onChange={(trapped) => set({ trapped })} testID="new-fault-trapped" />
      {f.trapped && notReachedOfficeWarning(f, online) ? (
        // Güvenlik: çekimsiz mahsur kaydı kimseye ulaşmaz; "haber gider" yazısı yerine bu uyarı ve arama düğmesi.
        <>
          <Banner tone="danger" text={t('offlineTrapped')} testID="new-fault-not-reached" />
          {callOffice}
        </>
      ) : f.trapped ? (
        <Banner tone="danger" text={tf('trappedWarning')} />
      ) : (
        <View style={{ gap: T.space.xs }}>
          <P small bold>{t('working')}</P>
          <Segmented
            testID="new-fault-working"
            value={f.working ? 'yes' : 'no'}
            options={[
              { value: 'yes', label: t('yes'), tone: 'success' },
              { value: 'no', label: t('no'), tone: 'danger' },
            ]}
            onChange={(x) => set({ working: x === 'yes' })}
          />
        </View>
      )}
      {canAssign ? (
        <View style={{ gap: T.space.xs }}>
          <Check label={t('selfAssign')} value={f.selfAssign} onChange={(selfAssign) => set({ selfAssign })} testID="new-fault-self" />
          <P small muted>{t('selfAssignHint')}</P>
        </View>
      ) : (
        <Row>
          <Check label={t('selfAssign')} value onChange={() => undefined} testID="new-fault-self" />
        </Row>
      )}
      {/* Çekimsizken "kaydedince arıza sayfanız açılır" doğru değildir: devam işlemleri gönderimden sonra açılır. */}
      {!canAssign && <P small muted>{online ? tf('selfAssigned') : t('queuedNext')}</P>}
      {canAssign && !online && <P small muted>{t('queuedNext')}</P>}
      {error && <Banner tone="danger" text={error} />}
      <Button
        testID="new-fault-save"
        variant={f.trapped ? 'danger' : 'primary'}
        title={online ? tf('submit') : t('saveOffline')}
        loading={busy}
        disabled={!faultFormReady(f)}
        disabledReason={!f.elevatorId ? tf('missing.elevator') : tf('missing.description')}
        onPress={() => void save()}
      />
    </Screen>
  );
}
