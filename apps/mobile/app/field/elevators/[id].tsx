import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { FirstLocationModal, type FirstLocationFix } from '../../../src/components/first-location';
import { useSubmit } from '../../../src/components/submit-feedback';
import { buildingLocationPath, saveBuildingLocation, startMaintenance } from '../../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../../src/field/data';
import { cardStartMode, directionsUrl, formatPhone, redLabelBlocks, telUrl } from '../../../src/field/today';
import type { FieldLocation } from '@artlift/shared';
import { useLocale } from '../../../src/i18n';
import { day } from '../../../src/lib/time';
import { Badge, Banner, Button, Card, Empty, P, Row, Screen } from '../../../src/ui/kit';

/** Asansör kartı (paketten): yönetici, adres, etiket ve bu asansördeki işlerim. */
export default function ElevatorScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const t = useTranslations('mobile');
  const tl = useTranslations('inspections.labelColor');
  const errors = useTranslations('errors');
  const tr = useTranslations('faults.runState');
  const { locale } = useLocale();
  const { session, services } = useApp();
  const perms = session.status === 'signedIn' ? session.me.permissions : [];
  const canInspect = perms.includes('inspection.record');
  const p = usePackage();
  const ob = useOutbox();
  const submit = useSubmit();
  const [starting, setStarting] = useState(false);
  const [locating, setLocating] = useState(false);
  const v = p.data;
  const e = v?.elevator(id);
  if (!v || !e) return <Screen><Empty text={t('common.notInPackage')} /></Screen>;
  const b = v.building(e.buildingId);
  const pkg = v.pkg!;
  const m = pkg.maintenances.find((x) => x.elevatorId === e.id && x.status !== 'COMPLETED');
  const faults = pkg.faults.filter((f) => f.elevatorId === e.id && f.status !== 'RESOLVED' && f.status !== 'CANCELLED');
  const wos = pkg.workOrders.filter((w) => w.elevatorIds.includes(e.id) || w.createdElevatorId === e.id);
  const via = { method: method === 'QR' ? 'QR' : 'MANUAL', code: code ?? e.code };
  const maps = directionsUrl(b?.latitude, b?.longitude, Platform.OS);
  const rules = pkg.templates.maintenanceRules;
  const needsBuildingLocation =
    rules.locationRequired &&
    !!b &&
    (b.latitude === null || b.longitude === null) &&
    !(ob.data ?? []).some((o) => o.path === buildingLocationPath(b.id) && o.status !== 'UNPROCESSED');
  // Kuyrukta başlatma varsa bakım başlamış sayılır (ikinci başlatma gönderilmez).
  const inProgress = !!m && (m.status === 'IN_PROGRESS' || (ob.data ?? []).some((o) => o.refId === m.id && o.action === 'MAINTENANCE_START' && o.status !== 'UNPROCESSED'));
  const label = `${e.code} ${t('field.maintenance.title').toLocaleLowerCase('tr')}`;
  /**
   * Saha taraması 19.12 (2c, bölüm 5): karttaki "Bakımı başlat" doğrudan başlatır; ikinci başlat ekranı yok. Başlatma
   * kuyruğa girer (çekimsizde de), sonra bakım ekranı açılır. Ret olursa bakım ekranındaki kırmızı bant sebebi söyler.
   */
  const go = async (location: FieldLocation | null, at: string) => {
    if (!m) return;
    setStarting(true);
    try {
      const item = await startMaintenance(services.outbox, { maintenanceId: m.id, code: via.code, label, method: via.method as 'QR' | 'MANUAL', qrSkipReason: '', location, at });
      await submit(item, { title: t('field.maintenance.title'), alert: false });
      router.replace({ pathname: '/field/[id]', params: { id: m.id } });
    } finally {
      setStarting(false);
    }
  };
  const startFromCard = async () => {
    if (!m) return;
    if (inProgress) return router.push({ pathname: '/field/[id]', params: { id: m.id } });
    const mode = cardStartMode({ method: via.method as 'QR' | 'MANUAL', qrRequired: rules.qrRequired, needsBuildingLocation });
    if (mode === 'screen') return router.push({ pathname: '/field/[id]', params: { id: m.id, ...via } });
    if (mode === 'locate') return setLocating(true);
    const atMs = Date.now();
    setStarting(true);
    const location = await services.location.forAction(atMs);
    await go(location, new Date(atMs).toISOString());
  };
  const saveLocation = async (fix: FirstLocationFix) => {
    const at = new Date().toISOString();
    await saveBuildingLocation(services.outbox, { buildingId: b!.id, label: `${b!.name} · ${t('field.elevator.startMaintenance')}`, location: fix, at, ref: { type: 'maintenance', id: m!.id } });
    setLocating(false);
    await go(fix, at);
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: e.code }} />
      {b && m && <FirstLocationModal visible={locating} buildingName={b.name} onSave={saveLocation} onCancel={() => setLocating(false)} />}
      <Card>
        <P bold>{elevatorTitle(e, b)}</P>
        <P small muted>{addressOf(b)}</P>
        <Row wrap>
          <Badge label={`${t('field.elevator.label')}: ${tl(e.labelColor)}${e.labelValidUntil ? ` · ${day(e.labelValidUntil, locale)}` : ''}`} tone={e.labelColor === 'RED' ? 'danger' : e.labelColor === 'YELLOW' ? 'warning' : 'muted'} />
          <Badge label={tr(e.runState)} tone={e.runState === 'NOT_WORKING' ? 'danger' : e.runState === 'WAITING_PARTS' ? 'warning' : 'success'} />
        </Row>
        {b?.managerName ? <P small>{`${t('field.elevator.manager')}: ${b.managerName}`}</P> : null}
        <Row wrap>
          {b?.managerPhone ? <Button small variant="secondary" title={`${t('common.call')} ${formatPhone(b.managerPhone)}`} onPress={() => void Linking.openURL(telUrl(b.managerPhone!))} testID="elevator-call" /> : null}
          {maps ? <Button small variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(maps)} /> : null}
        </Row>
      </Card>
      {/* Bu asansörde bana atanmış açık arıza varsa önce o gelir: QR'la gelen teknisyen yanlışlıkla bakım başlatmasın. */}
      {faults.map((f) => (
        <Button key={f.id} testID={`elevator-fault-${f.number}`} variant={f.trapped ? 'danger' : 'primary'} title={`${t('field.elevator.arriveFault')} · ${f.number}`} onPress={() => router.push({ pathname: '/field/faults/[id]', params: { id: f.id, ...via } })} />
      ))}
      {m && !inProgress && redLabelBlocks(e.labelColor, rules) ? (
        <Banner tone="danger" text={errors('elevator_red_label')} testID="red-label-block" />
      ) : m && (
        <Button
          testID="elevator-maintenance"
          variant={faults.length ? 'secondary' : 'primary'}
          title={inProgress ? t('field.elevator.continueMaintenance') : t('field.elevator.startMaintenance')}
          loading={starting}
          onPress={() => void startFromCard()}
        />
      )}
      {wos.map((w) => (
        <Button key={w.id} variant="secondary" title={`${t('field.elevator.arriveWorkOrder')} · ${w.number}`} onPress={() => router.push({ pathname: '/field/work-orders/[id]', params: { id: w.id, ...via } })} />
      ))}
      {perms.includes('fault.open') && (
        <Button variant="secondary" title={t('field.mobileToday.openFault')} onPress={() => router.push({ pathname: '/field/new-fault', params: { elevatorId: e.id } })} testID="elevator-new-fault" />
      )}
      {canInspect && (
        <Button variant="secondary" title={t('field.elevator.recordInspection')} onPress={() => router.push({ pathname: '/field/inspections/new', params: { elevatorId: e.id } })} />
      )}
      {!m && faults.length === 0 && wos.length === 0 && <Empty text={t('field.elevator.noWork')} />}
    </Screen>
  );
}
