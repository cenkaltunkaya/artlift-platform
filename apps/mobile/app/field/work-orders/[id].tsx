import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { MissingRecord } from '../../../src/components/missing-record';
import { PhotoStrip } from '../../../src/components/photo-strip';
import { SignaturePad } from '../../../src/components/signature-pad';
import { SiteStart } from '../../../src/components/site-start';
import { RejectionBanner, useSubmit } from '../../../src/components/submit-feedback';
import { CustomerTasks, EntriesList, ExtraWorkForm, InspectionForm, InspectionStart, UsageForm } from '../../../src/components/work-order-sections';
import { useOpenWeb } from '../../../src/components/use-open-web';
import { arriveWorkOrder, deliverWorkOrder, markStep, workOrderNote } from '../../../src/field/actions';
import { addressOf, pendingFor, useOutbox, usePackage } from '../../../src/field/data';
import { confirmThen } from '../../../src/field/fault-ui';
import { directionsUrl, formatPhone } from '../../../src/field/maintenance-form';
import { takePhoto } from '../../../src/field/photos';
import { signatureFile } from '../../../src/field/signature-file';
import type { SyncWorkOrderStep } from '../../../src/field/types';
import { useWorkOrderDraft } from '../../../src/field/work-order-draft';
import { completeState, customerTasksWithQueue, deliverBody, FIELD_OPEN, inspectionRows, deliverProblems, requiredStepsLeft, STEP_PHOTO_MAX, workOrderFromLive, type DeliverDraft, type WorkOrderLive } from '../../../src/field/work-order';
import { useErrorText } from '../../../src/i18n';
import { newClientId } from '../../../src/lib/ids';
import { hasInk, type Signature } from '../../../src/lib/signature-png';
import type { OutboxFile } from '../../../src/offline/types';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Check, Field, H2, P, Row, Screen } from '../../../src/ui/kit';

type StepDraft = { clientId: string; reason: string; note: string; photos: OutboxFile[] };
const newStepDraft = (): StepDraft => ({ clientId: newClientId(), reason: '', note: '', photos: [] });

/**
 * İş emri (24.12.2026 denetim, mobil-06): varış + adımlar (yapıldı / gerek yok + gerekçe, adım notu ve FOTOĞRAFI) + not;
 * çekim varken "İşi tamamla" ve imzalı TESLİM (web saha ekranıyla aynı uçlar ve kurallar; kural sunucuda). Yöneticiyi ara,
 * yol tarifi; müşteri işleri, son muayene formu, araçtan malzeme, ek iş ve geçmiş (`work-order-sections`). Kuruluş muayenesi
 * sonucu ve ofis işleri için "Web'de aç". Adım kayıtları istemci kimliğiyle tekilleşir ve çekimsiz çalışır.
 */
export default function WorkOrderScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const { services, flushNow, online, syncNow } = useApp();
  const t = useTranslations('mobile.field.workOrder');
  const tc = useTranslations('mobile.common');
  const tw = useTranslations('workOrders.field');
  const td = useTranslations('workOrders.delivery');
  const errorText = useErrorText();
  const openWeb = useOpenWeb();
  const submit = useSubmit();
  const qc = useQueryClient();
  const p = usePackage();
  const ob = useOutbox();
  const [steps, setSteps] = useState<Record<string, StepDraft>>({});
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const wd = useWorkOrderDraft(services.db, id);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dd, setDd] = useState<DeliverDraft>(() => ({ clientId: newClientId(), receiverName: '', managerInformed: false, signed: false, missingReason: '', warrantyMonths: '', note: '' }));
  const [signature, setSignature] = useState<Signature | null>(null);
  const [receiverTouched, setReceiverTouched] = useState(false);
  const [deliverError, setDeliverError] = useState<string | null>(null);

  // Tamamlama ve teslim sunucudaki güncel durumu ister (yetki, durum): çekim varken okunur.
  const live = useQuery({
    queryKey: ['work-order-live', id],
    enabled: online,
    retry: false,
    queryFn: () => services.api.get<WorkOrderLive>(`/work-orders/${id}`),
  });
  const settings = useQuery({
    queryKey: ['work-order-settings'],
    enabled: online && live.data?.status === 'COMPLETED' && !!live.data?.permissions.deliver,
    retry: false,
    staleTime: 60_000,
    queryFn: () => services.api.get<{ warrantyMonths?: number }>('/settings/work-orders'),
  });

  // Bekleyen kayıtlar (çekim gelince kendiliğinden) gidince sunucudaki ayrıntı ve geçmiş yenilenir.
  const waitingCount = pendingFor(ob.data, id).length;
  const lastWaiting = useRef(0);
  useEffect(() => {
    if (lastWaiting.current > 0 && waitingCount === 0) void qc.invalidateQueries({ queryKey: ['work-order-live', id] });
    lastWaiting.current = waitingCount;
  }, [waitingCount, qc, id]);

  const v = p.data;
  // Tamamlanan iş emri paketten çıkar; teslim için ekran sunucudaki ayrıntıyla çizilir.
  const fromLive = live.data ? workOrderFromLive(live.data) : null;
  const w = v?.pkg?.workOrders.find((x) => x.id === id) ?? fromLive?.order;
  if (!v || !w) return <Screen><MissingRecord text={tc('notInPackage')} loading={p.isLoading || live.isLoading} /></Screen>;
  const b = v.building(w.buildingId) ?? fromLive?.building;
  const queued = (ob.data ?? []).filter((o) => o.refId === id && o.status !== 'UNPROCESSED');
  const arrived = queued.some((o) => o.path.endsWith('/arrive')) || !!w.startedAt;
  const stepState = (s: SyncWorkOrderStep) => {
    const q = queued.filter((o) => o.path.includes(`/steps/${s.id}/`)).pop();
    return q ? ((q.body as { status: SyncWorkOrderStep['status'] }).status) : s.status;
  };
  const draftOf = (stepId: string) => steps[stepId] ?? newStepDraft();
  const setStep = (stepId: string, patch: Partial<StepDraft>) => setSteps((all) => ({ ...all, [stepId]: { ...(all[stepId] ?? newStepDraft()), ...patch } }));

  // mobil-06: müşteri işleri ve muayene formu çekim varken sunucudan, yoksa saha paketinden; üstüne kuyruktakiler biner.
  const src = online && fromLive ? fromLive.order : w;
  const dataAt = online && fromLive ? new Date(live.dataUpdatedAt).toISOString() : (v.pkg?.generatedAt ?? null);
  const inspection = src.inspection ?? null;
  const onQueued = () => void flushNow().then(() => qc.invalidateQueries({ queryKey: ['work-order-live', id] }));

  const refreshLive = async () => {
    await syncNow();
    await qc.invalidateQueries({ queryKey: ['work-order-live', id] });
  };

  const mark = async (s: SyncWorkOrderStep, status: 'DONE' | 'NOT_NEEDED') => {
    setError(null);
    const d = draftOf(s.id);
    const r = d.reason.trim();
    if (status === 'NOT_NEEDED' && r.length < 3) return setError(t('reasonRequired'));
    // Fotoğraflar adım taslağının kimliğindeki klasördedir; aynı kimlik kuyruk kaydına geçer (dosya taşınmaz).
    await markStep(services.outbox, id, s.id, `${w.number} · ${s.title}`, status, r, d.note, d.photos, d.clientId);
    setSteps((all) => {
      const { [s.id]: _done, ...rest } = all;
      return rest;
    });
    void flushNow().then(() => qc.invalidateQueries({ queryKey: ['work-order-live', id] }));
  };

  const addPhoto = async (s: SyncWorkOrderStep) => {
    const d = draftOf(s.id);
    setStep(s.id, d);
    setPhotoBusy(s.id);
    try {
      const ph = await takePhoto(services.files, d.clientId, 'photos', d.photos.length);
      if (ph) setStep(s.id, { photos: [...d.photos, ph] });
    } finally {
      setPhotoBusy(null);
    }
  };
  const removePhoto = (s: SyncWorkOrderStep, i: number) => {
    const d = draftOf(s.id);
    const gone = d.photos[i];
    if (gone) void services.files.removeFile(gone.uri);
    setStep(s.id, { photos: d.photos.filter((_, j) => j !== i) });
  };

  const elevatorCode = w.elevatorIds.map((e) => v.elevator(e)?.code).find(Boolean) ?? '';
  const maps = directionsUrl(Platform.OS, b);
  const localSteps = w.steps.map((s) => ({ ...s, status: stepState(s) }));
  const left = requiredStepsLeft(localSteps);
  const cs = completeState({ online, live: live.data, pendingForOrder: waitingCount });
  const liveStatus = live.data?.status ?? w.status;
  const fieldOpen = FIELD_OPEN.includes(liveStatus) && (live.data?.permissions.field ?? true);
  const elevators = w.elevatorIds.map((e) => {
    const l = live.data?.elevators.find((x) => x.id === e);
    const k = v.elevator(e);
    return { id: e, label: l?.name ?? k?.name ?? l?.code ?? k?.code ?? '', driveType: l?.driveType ?? k?.driveType ?? null };
  });
  const common = { id, number: w.number, onQueued };
  const canDeliver = online && liveStatus === 'COMPLETED' && !!live.data?.permissions.deliver;
  const deliverQueued = queued.find((o) => o.path.endsWith('/deliver') && o.status !== 'SENT');
  const managerName = live.data?.building.managerName ?? b?.managerName ?? null;
  const managerPhone = live.data?.building.managerPhone ?? b?.managerPhone ?? null;
  const draft: DeliverDraft = {
    ...dd,
    receiverName: receiverTouched ? dd.receiverName : (managerName ?? ''),
    signed: hasInk(signature),
    warrantyMonths: dd.warrantyMonths || String(settings.data?.warrantyMonths ?? 24),
  };
  const problems = deliverProblems(draft);

  const complete = () => {
    if (Object.keys(wd.draft?.answers ?? {}).length) return setError(t('inspectionUnsaved'));
    confirmThen(t('complete'), t('completeConfirm'), t('complete'), tc('cancel'), () => {
      void (async () => {
        setBusy(true);
        setError(null);
        try {
          // Önce bekleyen saha kayıtları gitmeli; aksi halde sunucu eksik adım görür (web ile aynı).
          await flushNow();
          if (pendingFor(await services.outbox.list(), id).length) return setError(tw('syncFirst'));
          await services.api.post(`/work-orders/${id}/complete`, {});
          await refreshLive();
        } catch (e) {
          setError(errorText(e));
        } finally {
          setBusy(false);
        }
      })();
    });
  };

  const deliver = async () => {
    setDeliverError(null);
    if (problems.length) return setDeliverError(td('needs'));
    setBusy(true);
    try {
      const sig = await signatureFile(services.files, draft.clientId, signature);
      const item = await deliverWorkOrder(services.outbox, id, `${w.number} · ${td('title')}`, deliverBody(draft, new Date().toISOString()), sig ? [sig] : []);
      const r = await submit(item, { title: td('title'), sentText: td('done', { number: w.number }) });
      if (r.kind === 'UNPROCESSED') {
        // Sunucu kabul etmedi (sebep kırmızı bantta): yazılanlar durur, yeni tekil kimlikle yeniden denenebilir.
        setDd((x) => ({ ...x, clientId: newClientId() }));
      } else {
        setSignature(null);
        await refreshLive();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="work-order-screen" refreshing={live.isFetching && !live.isLoading} onRefresh={() => void refreshLive()}>
      <Stack.Screen options={{ title: w.number }} />
      <Card>
        <P bold>{w.title}</P>
        <P small muted>{b?.name} · {addressOf(b)}</P>
        {(managerName || managerPhone) && (
          <Row wrap style={{ justifyContent: 'space-between' }}>
            <View style={{ flexShrink: 1, flexGrow: 1 }}>
              <P small muted>{t('manager')}</P>
              <P small bold>{[managerName, managerPhone ? formatPhone(managerPhone) : null].filter(Boolean).join(' · ')}</P>
            </View>
            {managerPhone ? <Button variant="secondary" title={tc('call')} onPress={() => void Linking.openURL(`tel:${managerPhone}`)} testID="wo-call-manager" /> : null}
          </Row>
        )}
        {maps ? <Button variant="secondary" title={tc('directions')} onPress={() => void Linking.openURL(maps)} testID="wo-directions" /> : null}
      </Card>
      <RejectionBanner refId={id} />
      {!arrived && !['COMPLETED', 'DELIVERED', 'CANCELLED'].includes(liveStatus) ? (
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
      {error && <Banner tone="danger" text={error} testID="wo-error" />}
      <View style={{ gap: T.space.sm }}>
        {w.steps.map((s) => {
          const st = stepState(s);
          const d = draftOf(s.id);
          return (
            <Card key={s.id} tone={st === 'DONE' ? undefined : 'brand'} testID={`wo-step-${st}`}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <P bold>{s.position}. {s.title}</P>
                </View>
                <Badge label={t(`stepStatus.${st}`)} tone={st === 'DONE' ? 'success' : st === 'NOT_NEEDED' ? 'muted' : 'warning'} />
              </Row>
              {st === 'TODO' && !['COMPLETED', 'DELIVERED', 'CANCELLED'].includes(liveStatus) && (
                <>
                  <PhotoStrip photos={d.photos} max={STEP_PHOTO_MAX} busy={photoBusy === s.id} onAdd={() => void addPhoto(s)} onRemove={(i) => removePhoto(s, i)} />
                  <Field label={t('stepNote')} value={d.note} maxLength={1000} onChangeText={(x) => setStep(s.id, { note: x })} />
                  <Field label={t('reason')} value={d.reason} maxLength={300} onChangeText={(x) => setStep(s.id, { reason: x })} />
                  <Row gap={T.space.sm}>
                    <Button flex small variant="success" title={t('done')} onPress={() => void mark(s, 'DONE')} testID="wo-step-done" />
                    <Button flex small variant="secondary" title={t('notNeeded')} onPress={() => void mark(s, 'NOT_NEEDED')} />
                  </Row>
                </>
              )}
            </Card>
          );
        })}
      </View>
      <CustomerTasks {...common} tasks={customerTasksWithQueue(src.customerTasks ?? [], queued, dataAt)} editable={fieldOpen || (liveStatus === 'COMPLETED' && !!live.data?.permissions.field)} />
      {inspection && wd.draft ? (
        <InspectionForm {...common} inspection={inspection} rows={inspectionRows(inspection, queued, dataAt, wd.draft.answers)} override={live.data?.inspection?.override?.reason ?? null} draft={wd.draft} patch={wd.patch} editable={fieldOpen} />
      ) : !inspection && fieldOpen && elevators.length > 0 && src.inspectionRequired ? (
        <InspectionStart id={id} elevators={elevators} onStarted={refreshLive} />
      ) : null}
      {fieldOpen && wd.draft && <UsageForm {...common} draft={wd.draft} patch={wd.patch} catalog={v.catalog?.items ?? []} elevatorId={w.elevatorIds.length === 1 ? w.elevatorIds[0]! : null} />}
      {(fieldOpen || (liveStatus === 'COMPLETED' && !!live.data?.permissions.field)) && wd.draft && <ExtraWorkForm {...common} draft={wd.draft} patch={wd.patch} />}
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

      {/* Tamamlama: çekim + sunucunun verdiği yetki; önce bekleyen kayıtlar gitmeli. */}
      {cs === 'OFFLINE' && liveStatus !== 'DELIVERED' && <P small muted>{t('completeOffline')}</P>}
      {(cs === 'READY' || cs === 'SYNC_FIRST') && (
        <>
          {left > 0 && <P small muted>{tw('stepsLeft', { count: left })}</P>}
          <Button title={t('complete')} variant="success" loading={busy} onPress={complete} testID="wo-complete" />
        </>
      )}

      {liveStatus === 'COMPLETED' && live.data && !live.data.permissions.deliver && <Banner tone="success" text={tw('completedWaiting')} />}
      {deliverQueued && <Banner tone="warning" text={t('deliverQueued')} />}
      {canDeliver && !deliverQueued && (
        <Card testID="wo-deliver">
          <H2>{tw('deliverTitle')}</H2>
          <P small muted>{tw('deliverHint')}</P>
          <Field
            label={td('receiverName')}
            value={draft.receiverName}
            maxLength={120}
            autoCorrect={false}
            onChangeText={(x) => {
              setReceiverTouched(true);
              setDd((o) => ({ ...o, receiverName: x }));
            }}
          />
          <Check label={td('managerInformed')} value={dd.managerInformed} onChange={(x) => setDd((o) => ({ ...o, managerInformed: x }))} testID="wo-manager-informed" />
          <SignaturePad value={signature} onChange={setSignature} label={td('signature')} testID="wo-signature" />
          {!draft.signed && <Field label={td('missingReason')} hint={td('missingReasonHint')} multiline maxLength={300} value={dd.missingReason} onChangeText={(x) => setDd((o) => ({ ...o, missingReason: x }))} />}
          <Field label={td('warrantyMonths')} keyboardType="number-pad" value={draft.warrantyMonths} maxLength={3} onChangeText={(x) => setDd((o) => ({ ...o, warrantyMonths: x.replace(/\D/g, '') }))} />
          <Field label={td('note')} value={dd.note} maxLength={2000} onChangeText={(x) => setDd((o) => ({ ...o, note: x }))} />
          {deliverError && <Banner tone="danger" text={deliverError} />}
          <Button title={td('confirm')} loading={busy} onPress={() => void deliver()} testID="wo-deliver-confirm" />
        </Card>
      )}
      {live.data?.delivery && <Banner tone="success" text={t('delivered', { name: live.data.delivery.receiverName ?? '' })} testID="wo-delivered" />}

      {live.data ? <EntriesList live={live.data} /> : !online ? <P small muted>{t('historyOffline')}</P> : null}

      <Card>
        <P small muted>{t('webMoreHint')}</P>
        <Button variant="secondary" title={`${t('webMore')} ↗`} disabled={!online} disabledReason={tc('webNeedsInternet')} onPress={() => openWeb(`/field/work-orders/${id}`)} testID="wo-open-web" />
      </Card>
    </Screen>
  );
}
