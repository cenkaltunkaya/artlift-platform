import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { MissingRecord } from '../../../src/components/missing-record';
import { SiteStart } from '../../../src/components/site-start';
import { RejectionBanner } from '../../../src/components/submit-feedback';
import { arriveWorkOrder, markStep, workOrderNote } from '../../../src/field/actions';
import { addressOf, useOutbox, usePackage } from '../../../src/field/data';
import type { SyncWorkOrderStep } from '../../../src/field/types';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Field, H2, P, Row, Screen } from '../../../src/ui/kit';

/** İş emri: varış + adımlar (yapıldı / gerek yok + gerekçe) + not. Kayıtlar istemci kimliğiyle tekilleşir. */
export default function WorkOrderScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const { services, flushNow } = useApp();
  const t = useTranslations('mobile.field.workOrder');
  const tc = useTranslations('mobile.common');
  const p = usePackage();
  const ob = useOutbox();
  const [reason, setReason] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const v = p.data;
  const w = v?.pkg?.workOrders.find((x) => x.id === id);
  if (!v || !w) return <Screen><MissingRecord text={tc('notInPackage')} loading={p.isLoading} /></Screen>;
  const b = v.building(w.buildingId);
  const queued = (ob.data ?? []).filter((o) => o.refId === id && o.status !== 'UNPROCESSED');
  const arrived = queued.some((o) => o.path.endsWith('/arrive')) || !!w.startedAt;
  const stepState = (s: SyncWorkOrderStep) => {
    const q = queued.filter((o) => o.path.includes(`/steps/${s.id}/`)).pop();
    return q ? ((q.body as { status: SyncWorkOrderStep['status'] }).status) : s.status;
  };
  const mark = async (s: SyncWorkOrderStep, status: 'DONE' | 'NOT_NEEDED') => {
    setError(null);
    const r = (reason[s.id] ?? '').trim();
    if (status === 'NOT_NEEDED' && r.length < 3) return setError(t('reasonRequired'));
    await markStep(services.outbox, id, s.id, `${w.number} · ${s.title}`, status, r, '', []);
    void flushNow();
  };
  const elevatorCode = w.elevatorIds.map((e) => v.elevator(e)?.code).find(Boolean) ?? '';
  return (
    <Screen testID="work-order-screen">
      <Stack.Screen options={{ title: w.number }} />
      <Card>
        <P bold>{w.title}</P>
        <P small muted>{b?.name} · {addressOf(b)}</P>
      </Card>
      <RejectionBanner refId={id} />
      {!arrived ? (
        <SiteStart
          title={t('arrive')}
          method={method === 'QR' ? 'QR' : 'MANUAL'}
          qrRequired={false}
          locationRequired={false}
          canSkipQr
          building={b}
          askLocation={v.pkg?.templates.maintenanceRules.locationRequired ?? true}
          locationRef={{ type: 'workOrder', id }}
          onStart={async (a) => {
            await arriveWorkOrder(services.outbox, { workOrderId: id, label: `${w.number} · ${t('arrive')}`, method: a.method === 'QR' ? 'QR' : 'LOCATION', code: a.method === 'QR' ? (code ?? elevatorCode) : '', location: a.location, at: a.at });
            void flushNow();
          }}
        />
      ) : null}
      <H2>{t('steps')}</H2>
      {error && <Banner tone="danger" text={error} />}
      <View style={{ gap: T.space.sm }}>
        {w.steps.map((s) => {
          const st = stepState(s);
          return (
            <Card key={s.id} tone={st === 'DONE' ? undefined : 'brand'}>
              <Row style={{ justifyContent: 'space-between' }}>
                <P bold>{s.position}. {s.title}</P>
                <Badge label={t(`stepStatus.${st}`)} tone={st === 'DONE' ? 'success' : st === 'NOT_NEEDED' ? 'muted' : 'warning'} />
              </Row>
              {st === 'TODO' && (
                <>
                  <Field label={t('reason')} value={reason[s.id] ?? ''} onChangeText={(x) => setReason({ ...reason, [s.id]: x })} />
                  <Row gap={T.space.sm}>
                    <Button flex small variant="success" title={t('done')} onPress={() => void mark(s, 'DONE')} />
                    <Button flex small variant="secondary" title={t('notNeeded')} onPress={() => void mark(s, 'NOT_NEEDED')} />
                  </Row>
                </>
              )}
            </Card>
          );
        })}
      </View>
      <Field label={t('note')} multiline value={note} onChangeText={setNote} />
      <Button
        variant="secondary"
        title={t('addNote')}
        disabled={!note.trim()}
        onPress={async () => {
          await workOrderNote(services.outbox, id, `${w.number} · ${t('note')}`, note);
          setNote('');
          void flushNow();
        }}
      />
    </Screen>
  );
}
