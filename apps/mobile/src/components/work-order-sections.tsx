import type { DriveType, InspectionResult } from '@artlift/shared';
import { useState } from 'react';
import { Image, View } from 'react-native';
import { useLocale, useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { answerInspection, markCustomerTask, workOrderExtraWork, workOrderUsage } from '../field/actions';
import { takePhoto } from '../field/photos';
import type { CatalogItem, SyncInspection } from '../field/types';
import { customerTasksWithQueue, inspectionCounts, inspectionRows, STEP_PHOTO_MAX, type InspectionRow, type WorkOrderEntry, type WorkOrderLive } from '../field/work-order';
import type { WorkOrderDraft } from '../field/work-order-draft';
import { API_URL } from '../config';
import { useErrorText } from '../i18n';
import { newClientId } from '../lib/ids';
import { dateTime } from '../lib/time';
import { T } from '../ui/theme';
import { Badge, Banner, Button, Card, Divider, Field, H2, P, Row, Segmented } from '../ui/kit';
import { PartsEditor } from './parts-editor';
import { PhotoStrip } from './photo-strip';

/**
 * mobil-06 — iş emri ekranının web saha ekranıyla eşitlenen bölümleri: müşteri işleri, son muayene formu, araçtan malzeme,
 * ek iş ve geçmiş. Kayıtlar kuyruğa girer (çekimsiz çalışır); kural ve yetki sunucudadır.
 */
type Common = { id: string; number: string; onQueued: () => void };

/** Kuyruğa bir kez girer: aynı kimlik zaten kuyruktaysa (uygulama taslak silinmeden kapandıysa) ikinci kayıt açılmaz. */
function useOnce() {
  const { services } = useApp();
  return async (clientId: string, run: () => Promise<unknown>) => {
    if (!(await services.outbox.get(clientId))) await run();
  };
}

export function CustomerTasks({ id, number, onQueued, tasks, editable }: Common & { tasks: ReturnType<typeof customerTasksWithQueue>; editable: boolean }) {
  const { services } = useApp();
  const t = useTranslations('workOrders.tasks');
  const tw = useTranslations('workOrders.taskStatus');
  const tm = useTranslations('mobile.field.workOrder');
  if (!tasks.length) return null;
  const pending = tasks.filter((x) => x.status === 'PENDING').length;
  return (
    <>
      <H2>{t('title')}</H2>
      <Card testID="wo-customer-tasks">
        <P small muted>{pending ? t('pending', { count: pending }) : t('description')}</P>
        {tasks.map((x, i) => (
          <View key={x.id} style={{ gap: T.space.xs }}>
            {i > 0 && <Divider />}
            <P bold>{x.title}</P>
            <Row wrap>
              <Badge label={tw(x.status)} tone={x.status === 'DONE' ? 'success' : 'warning'} />
              {x.waiting && <Badge label={tm('waiting')} />}
            </Row>
            {editable && (
              <Button
                small
                variant="secondary"
                testID={`wo-task-${x.status}`}
                title={x.status === 'DONE' ? t('markPending') : t('markDone')}
                onPress={() => void markCustomerTask(services.outbox, { workOrderId: id, clientId: newClientId(), label: `${number} · ${x.title}` }, x.id, x.status === 'DONE' ? 'PENDING' : 'DONE').then(onQueued)}
              />
            )}
          </View>
        ))}
      </Card>
    </>
  );
}

const DRIVES: DriveType[] = ['HYDRAULIC', 'TRACTION_MR', 'TRACTION_MRL'];

/** Formu başlatma: maddeler sunucudaki şablondan kopyalanır, bu yüzden çekim ister. */
export function InspectionStart({ id, elevators, onStarted }: { id: string; elevators: { id: string; label: string; driveType: string | null }[]; onStarted: () => Promise<void> }) {
  const { services, online } = useApp();
  const t = useTranslations('workOrders.inspection');
  const td = useTranslations('workOrders.driveType');
  const tm = useTranslations('mobile.field.workOrder');
  const errorText = useErrorText();
  const [chosen, setChosen] = useState<string | null>(null);
  const [drive, setDrive] = useState<DriveType | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e = elevators.length === 1 ? elevators[0] : elevators.find((x) => x.id === chosen);
  const needType = !!e && !e.driveType;
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await services.api.post(`/work-orders/${id}/inspection/start`, { elevatorId: e!.id, ...(needType && drive ? { driveType: drive } : {}) });
      await onStarted();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <H2>{t('title')}</H2>
      <Card testID="wo-inspection-start">
        <P small muted>{t('requiredText')}</P>
        {elevators.length > 1 && <Segmented value={chosen} options={elevators.map((x) => ({ value: x.id, label: x.label }))} onChange={setChosen} testID="wo-inspection-elevator" />}
        {e?.driveType ? <P small muted>{t('driveTypeIs', { type: td(e.driveType as DriveType) })}</P> : null}
        {needType && (
          <>
            <P small bold>{t('driveType')}</P>
            <P small muted>{t('driveTypeHint')}</P>
            <Segmented value={drive} options={DRIVES.map((k) => ({ value: k, label: td(k) }))} onChange={setDrive} testID="wo-inspection-drive" />
          </>
        )}
        {error && <Banner tone="danger" text={error} />}
        <Button title={t('start')} loading={busy} disabled={!online || !e || (needType && !drive)} disabledReason={online ? null : tm('inspectionStartOffline')} onPress={() => void start()} testID="wo-inspection-start-button" />
      </Card>
    </>
  );
}

export function InspectionForm({ id, number, onQueued, inspection, rows, override, draft, patch, editable }: Common & { inspection: SyncInspection; rows: InspectionRow[]; override: string | null; draft: WorkOrderDraft; patch: (p: Partial<WorkOrderDraft>) => void; editable: boolean }) {
  const { services } = useApp();
  const once = useOnce();
  const t = useTranslations('workOrders.inspection');
  const tw = useTranslations('workOrders');
  const tm = useTranslations('mobile.field.workOrder');
  const [busy, setBusy] = useState(false);
  const counts = inspectionCounts(rows);
  const unsaved = Object.keys(draft.answers).length;
  const set = (r: InspectionRow, result: InspectionResult, value: string) => patch({ answers: { ...draft.answers, [r.id]: { result, value } } });
  const save = async () => {
    setBusy(true);
    try {
      await once(draft.answersId, () => answerInspection(services.outbox, { workOrderId: id, clientId: draft.answersId, label: `${number} · ${t('title')}` }, draft.answers));
      patch({ answers: {}, answersId: newClientId() });
      onQueued();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <H2>{t('title')}</H2>
      <Card testID="wo-inspection">
        <P small muted>{tw(`driveType.${inspection.driveType}`)}</P>
        <Row wrap>
          <Badge tone="success" label={t('okCount', { count: counts.ok })} />
          {counts.notOk > 0 && <Badge tone="danger" label={t('notOkCount', { count: counts.notOk })} />}
          {counts.unanswered > 0 && <Badge label={t('unansweredCount', { count: counts.unanswered })} />}
        </Row>
        {counts.notOk > 0 && !override && <Banner tone="danger" text={t('notOkBlocks')} />}
        {[...new Set(rows.map((r) => r.section))].map((sec) => (
          <View key={sec} style={{ gap: T.space.md }}>
            <P small muted bold>{tw(`section.${sec}`)}</P>
            {rows.filter((r) => r.section === sec).map((r) => (
              <View key={r.id} style={{ gap: T.space.xs }} testID={`wo-inspection-item-${r.id}`}>
                <P small bold>{r.title}</P>
                {r.waiting && <Badge label={tm('waiting')} />}
                {editable ? (
                  <Segmented
                    value={r.result}
                    testID={`wo-inspection-${r.id}`}
                    options={(['OK', 'NOT_OK', 'NA'] as const).map((k) => ({ value: k, label: tw(`inspectionResult.${k}`), tone: k === 'OK' ? ('success' as const) : k === 'NOT_OK' ? ('danger' as const) : undefined }))}
                    onChange={(k) => set(r, k, r.value)}
                  />
                ) : (
                  <P small muted>{r.result ? `${tw(`inspectionResult.${r.result}`)}${r.value ? ` · ${r.value} ${r.unit ?? ''}` : ''}` : '—'}</P>
                )}
                {editable && r.unit ? <Field label={tm('inspectionValue', { unit: r.unit })} accessibilityLabel={t('valueOf', { title: r.title })} keyboardType="decimal-pad" maxLength={40} value={r.value} onChangeText={(x) => set(r, r.result ?? 'OK', x)} /> : null}
              </View>
            ))}
          </View>
        ))}
        {unsaved > 0 && <Button title={tm('inspectionSave', { count: unsaved })} loading={busy} onPress={() => void save()} testID="wo-inspection-save" />}
      </Card>
    </>
  );
}

export function UsageForm({ id, number, onQueued, draft, patch, catalog, elevatorId }: Common & { draft: WorkOrderDraft; patch: (p: Partial<WorkOrderDraft>) => void; catalog: CatalogItem[]; elevatorId: string | null }) {
  const { services } = useApp();
  const once = useOnce();
  const t = useTranslations('workOrders.field');
  const tf = useTranslations('field.form');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await once(draft.partsId, () => workOrderUsage(services.outbox, { workOrderId: id, clientId: draft.partsId, label: `${number} · ${tf('parts')}` }, draft.parts));
      patch({ parts: [], partsId: newClientId() });
      onQueued();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <H2>{tf('parts')}</H2>
      <P small muted>{tf('partsHint')}</P>
      <PartsEditor parts={draft.parts} onChange={(parts) => patch({ parts })} catalog={catalog} elevatorId={elevatorId} testID="wo-parts" />
      {draft.parts.length > 0 && <Button title={t('saveUsage', { count: draft.parts.length })} loading={busy} onPress={() => void save()} testID="wo-usage-save" />}
    </>
  );
}

export function ExtraWorkForm({ id, number, onQueued, draft, patch }: Common & { draft: WorkOrderDraft; patch: (p: Partial<WorkOrderDraft>) => void }) {
  const { services } = useApp();
  const once = useOnce();
  const t = useTranslations('workOrders.field');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await once(draft.extraId, () => workOrderExtraWork(services.outbox, { workOrderId: id, clientId: draft.extraId, label: `${number} · ${t('extraTitle')}` }, draft.note, draft.photos));
      patch({ note: '', photos: [], extraId: newClientId() });
      onQueued();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card testID="wo-extra">
      <P bold>{t('extraTitle')}</P>
      <P small muted>{t('extraHint')}</P>
      <Field label={t('extraText')} multiline maxLength={2000} value={draft.note} onChangeText={(note) => patch({ note })} testID="wo-extra-text" />
      <PhotoStrip
        photos={draft.photos}
        max={STEP_PHOTO_MAX}
        busy={photoBusy}
        onAdd={() => {
          setPhotoBusy(true);
          void takePhoto(services.files, draft.extraId, 'photos', draft.photos.length)
            .then((ph) => ph && patch({ photos: [...draft.photos, ph] }))
            .finally(() => setPhotoBusy(false));
        }}
        onRemove={(i) => {
          const gone = draft.photos[i];
          if (gone) void services.files.removeFile(gone.uri);
          patch({ photos: draft.photos.filter((_, j) => j !== i) });
        }}
      />
      <Button variant="secondary" title={t('extraSend')} loading={busy} disabled={draft.note.trim().length < 3 || photoBusy} onPress={() => void send()} testID="wo-extra-send" />
    </Card>
  );
}

const LIMIT = 5;
type Line = { name?: string; quantity?: string | number; outOfQuote?: boolean };

export function EntriesList({ live }: { live: WorkOrderLive }) {
  const { services } = useApp();
  const t = useTranslations('workOrders.entries');
  const tw = useTranslations('workOrders');
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const entries = live.entries ?? [];
  const steps = new Map(live.steps.map((s) => [s.id, s.title]));
  const lines = (v: unknown) => ((v as Line[] | undefined) ?? []).map((p) => `${p.name} × ${p.quantity}${p.outOfQuote ? ` (${t('outOfQuote')})` : ''}`).join(', ');
  const join = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(' · ');
  const body = (e: WorkOrderEntry): string => {
    const d = e.data;
    switch (e.kind) {
      case 'STEP':
        return join(t('step', { title: steps.get(e.stepId ?? '') ?? '—', status: tw(`stepStatus.${(d.status as 'DONE') ?? 'DONE'}`) }), d.reason ? String(d.reason) : '', e.text);
      case 'ARRIVAL':
        return join(t(`arrival.${(d.method as 'QR') ?? 'QR'}`), e.locationStatus === 'FAR' && t('far', { distance: e.distanceM ?? 0 }), d.qrSkipReason ? String(d.qrSkipReason) : '');
      case 'USAGE':
        return `${t('usage')}: ${lines(d.parts)}`;
      case 'DISPATCH':
      case 'RETURN':
        return join(`${t(e.kind === 'DISPATCH' ? 'dispatch' : 'return', { number: String(d.movementNumber ?? '') })}: ${lines(d.lines)}`, e.text);
      case 'CUSTOMER_TASK':
        return t('task', { title: e.text, status: tw(`taskStatus.${(d.status as 'DONE') ?? 'DONE'}`) });
      case 'INSPECTION':
        return t('inspection', { count: Object.keys((d.answers as object) ?? {}).length });
      case 'EXTRA_WORK':
        return `${t('extraWork')}: ${e.text}`;
      case 'ADDENDUM':
        return `${t('addendum')}: ${e.text}`;
      default:
        return e.text;
    }
  };
  return (
    <>
      <H2>{t('title')}</H2>
      <Card testID="wo-entries">
        {entries.length === 0 && <P small muted>{t('empty')}</P>}
        {(all ? entries : entries.slice(0, LIMIT)).map((e, i) => (
          <View key={e.id} style={{ gap: T.space.xs }}>
            {i > 0 && <Divider />}
            <P small tone={e.kind === 'EXTRA_WORK' ? 'warning' : undefined}>{body(e)}</P>
            <P small muted>{join(e.createdBy ? `${e.createdBy.firstName} ${e.createdBy.lastName}` : '', dateTime(e.occurredAt, locale))}</P>
            {e.photoFileIds.length > 0 && (
              <Row wrap>
                {e.photoFileIds.map((f, n) => (
                  <Image key={f} accessibilityLabel={tw('photoN', { n: n + 1 })} source={{ uri: `${API_URL}/work-orders/${live.id}/files/${f}`, headers: services.api.imageHeaders() }} style={{ width: 72, height: 72, borderRadius: T.radius.md }} />
                ))}
              </Row>
            )}
          </View>
        ))}
        {!all && entries.length > LIMIT && <Button small variant="ghost" title={t('showAll', { count: entries.length })} onPress={() => setAll(true)} testID="wo-entries-all" />}
      </Card>
    </>
  );
}
