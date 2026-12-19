import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { ApiError } from '../../src/api/client';
import { useApp } from '../../src/app-state';
import { addressOf, elevatorTitle, usePackage } from '../../src/field/data';
import { faultBody, faultFormReady, pickElevators, type NewFaultForm } from '../../src/field/new-fault';
import { useErrorText } from '../../src/i18n';
import { T } from '../../src/ui/theme';
import { Banner, Button, Card, Check, Empty, Field, H2, P, Row, Screen, Segmented } from '../../src/ui/kit';

/**
 * Teknisyen "Arıza aç" (saha taraması 19.12, 4/9): kısa form. Önce kendi asansörlerim; QR/asansör kartından gelindiyse o
 * asansör seçili. Arıza numarası sunucuda üretilir ve teknisyene atanır, bu yüzden kayıt için çekim gerekir (web de
 * kuyruğa almıyor). Kaydedince paket yenilenir ve telefonun arıza ekranı açılır.
 */
export default function NewFaultScreen() {
  const { elevatorId: preset } = useLocalSearchParams<{ elevatorId?: string }>();
  const { services, session, online, syncNow } = useApp();
  const t = useTranslations('mobile.field.mobileToday.fault');
  const tf = useTranslations('faults.form');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const p = usePackage();
  const v = p.data;
  const me = session.status === 'signedIn' ? session.me : null;
  const canAssign = !!me?.permissions.includes('fault.assign');
  const [f, setF] = useState<NewFaultForm>({ elevatorId: preset ?? '', description: '', trapped: false, working: false, selfAssign: true });
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const set = (patch: Partial<NewFaultForm>) => setF((x) => ({ ...x, ...patch }));
  const list = useMemo(() => (v?.pkg ? pickElevators(v.pkg.elevators, v.building, q) : []), [v, q]);
  if (!me || !me.permissions.includes('fault.open')) return <Screen><Empty text={tc('error')} /></Screen>;

  const e = f.elevatorId ? v?.elevator(f.elevatorId) : undefined;
  const b = e ? v?.building(e.buildingId) : undefined;
  const open = (v?.pkg?.faults ?? []).filter((x) => x.elevatorId === f.elevatorId && x.status !== 'RESOLVED' && x.status !== 'CANCELLED');
  const tErr = (k?: string) => (k ? errorText({ body: { messageKey: k } }) : null);

  const save = async () => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const r = await services.api.post<{ id: string; number: string; status: string }>('/faults', faultBody(f, { canAssign, myUserId: me.user.id }));
      // Arıza telefona insin: arıza ekranı paketten okur.
      await syncNow();
      if (r.status === 'OPEN') router.replace('/field/faults');
      else router.replace({ pathname: '/field/faults/[id]', params: { id: r.id } });
    } catch (err) {
      if (err instanceof ApiError && err.body.fields) setFields(err.body.fields);
      else setError(err instanceof ApiError && err.isNetwork ? tc('needsConnection') : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="new-fault-screen">
      <P small muted>{t('hint')}</P>
      {!online && <Banner tone="warning" text={tc('needsConnection')} />}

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
      {f.trapped ? (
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
      {!canAssign && <P small muted>{tf('selfAssigned')}</P>}
      {error && <Banner tone="danger" text={error} />}
      <Button
        testID="new-fault-save"
        variant={f.trapped ? 'danger' : 'primary'}
        title={tf('submit')}
        loading={busy}
        disabled={!faultFormReady(f) || !online}
        disabledReason={!online ? tc('needsConnection') : !f.elevatorId ? tf('missing.elevator') : tf('missing.description')}
        onPress={() => void save()}
      />
    </Screen>
  );
}
