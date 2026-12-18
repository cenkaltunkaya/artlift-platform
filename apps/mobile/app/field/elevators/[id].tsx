import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Linking, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { addressOf, elevatorTitle, usePackage } from '../../../src/field/data';
import { useLocale } from '../../../src/i18n';
import { day } from '../../../src/lib/time';
import { Badge, Button, Card, Empty, P, Row, Screen } from '../../../src/ui/kit';

/** Asansör kartı (paketten): yönetici, adres, etiket ve bu asansördeki işlerim. */
export default function ElevatorScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const t = useTranslations('mobile');
  const tl = useTranslations('inspections.labelColor');
  const tr = useTranslations('faults.runState');
  const { locale } = useLocale();
  const { session } = useApp();
  const canInspect = session.status === 'signedIn' && session.me.permissions.includes('inspection.record');
  const p = usePackage();
  const v = p.data;
  const e = v?.elevator(id);
  if (!v || !e) return <Screen><Empty text={t('common.notInPackage')} /></Screen>;
  const b = v.building(e.buildingId);
  const pkg = v.pkg!;
  const m = pkg.maintenances.find((x) => x.elevatorId === e.id && x.status !== 'COMPLETED');
  const faults = pkg.faults.filter((f) => f.elevatorId === e.id && f.status !== 'RESOLVED' && f.status !== 'CANCELLED');
  const wos = pkg.workOrders.filter((w) => w.elevatorIds.includes(e.id) || w.createdElevatorId === e.id);
  const via = { method: method === 'QR' ? 'QR' : 'MANUAL', code: code ?? e.code };
  const maps = b?.latitude != null && b.longitude != null ? (Platform.OS === 'ios' ? `maps:0,0?q=${b.latitude},${b.longitude}` : `geo:${b.latitude},${b.longitude}?q=${b.latitude},${b.longitude}`) : null;
  return (
    <Screen>
      <Stack.Screen options={{ title: e.code }} />
      <Card>
        <P bold>{elevatorTitle(e, b)}</P>
        <P small muted>{addressOf(b)}</P>
        <Row wrap>
          <Badge label={`${t('field.elevator.label')}: ${tl(e.labelColor)}${e.labelValidUntil ? ` · ${day(e.labelValidUntil, locale)}` : ''}`} tone={e.labelColor === 'RED' ? 'danger' : e.labelColor === 'YELLOW' ? 'warning' : 'muted'} />
          <Badge label={tr(e.runState)} tone={e.runState === 'NOT_WORKING' ? 'danger' : e.runState === 'WAITING_PARTS' ? 'warning' : 'success'} />
        </Row>
        {b?.managerName ? <P small>{`${t('field.elevator.manager')}: ${b.managerName}`}</P> : null}
        <Row wrap>
          {b?.managerPhone ? <Button small variant="secondary" title={`${t('common.call')} ${b.managerPhone}`} onPress={() => void Linking.openURL(`tel:${b.managerPhone}`)} /> : null}
          {maps ? <Button small variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(maps)} /> : null}
        </Row>
      </Card>
      {/* Bu asansörde bana atanmış açık arıza varsa önce o gelir: QR'la gelen teknisyen yanlışlıkla bakım başlatmasın. */}
      {faults.map((f) => (
        <Button key={f.id} testID={`elevator-fault-${f.number}`} variant={f.trapped ? 'danger' : 'primary'} title={`${t('field.elevator.arriveFault')} · ${f.number}`} onPress={() => router.push({ pathname: '/field/faults/[id]', params: { id: f.id, ...via } })} />
      ))}
      {m && (
        <Button
          testID="elevator-maintenance"
          variant={faults.length ? 'secondary' : 'primary'}
          title={m.status === 'IN_PROGRESS' ? t('field.elevator.continueMaintenance') : t('field.elevator.startMaintenance')}
          onPress={() => router.push({ pathname: '/field/[id]', params: { id: m.id, ...via } })}
        />
      )}
      {wos.map((w) => (
        <Button key={w.id} variant="secondary" title={`${t('field.elevator.arriveWorkOrder')} · ${w.number}`} onPress={() => router.push({ pathname: '/field/work-orders/[id]', params: { id: w.id, ...via } })} />
      ))}
      {canInspect && (
        <Button variant="secondary" title={t('field.elevator.recordInspection')} onPress={() => router.push({ pathname: '/field/inspections/new', params: { elevatorId: e.id } })} />
      )}
      {!m && faults.length === 0 && wos.length === 0 && <Empty text={t('field.elevator.noWork')} />}
    </Screen>
  );
}
