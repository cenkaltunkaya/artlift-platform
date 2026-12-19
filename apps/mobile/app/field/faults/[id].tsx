import { FAULT_CAUSES, RUN_STATES, type FaultCause, type RunState } from '@artlift/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { FaultyItemsEditor } from '../../../src/components/checklist';
import { PartsEditor } from '../../../src/components/parts-editor';
import { PhotoStrip } from '../../../src/components/photo-strip';
import { SiteStart } from '../../../src/components/site-start';
import { RejectionBanner, useSubmit } from '../../../src/components/submit-feedback';
import { arriveFault, completeFault, departFault, leaveSite, requestParts, seenFault } from '../../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../../src/field/data';
import { clearDraft, loadDraft, saveDraft, type Draft, type DraftPart } from '../../../src/field/drafts';
import { takePhoto } from '../../../src/field/photos';
import { useLocale } from '../../../src/i18n';
import { newClientId } from '../../../src/lib/ids';
import { dateTime } from '../../../src/lib/time';
import type { OutboxFile } from '../../../src/offline/types';
import { Badge, Banner, Button, Card, Check, Empty, Field, H2, P, Row, Screen, Segmented } from '../../../src/ui/kit';

const PHOTO_MAX = 3;

/** Arıza: yola çıktım → varış (QR + konum) → form / acil parça talebi / sonra döneceğim → kapat. Çekimsiz çalışır. */
export default function FaultScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const { services, session } = useApp();
  const submit = useSubmit();
  const canSkipQr = session.status === 'signedIn' && session.me.permissions.includes('maintenance.skip_qr');
  const [starting, setStarting] = useState(false);
  const to = useTranslations('mobile.field.outbox');
  const t = useTranslations('mobile');
  const tf = useTranslations('faults');
  const { locale } = useLocale();
  const p = usePackage();
  const ob = useOutbox();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pr, setPr] = useState<{ clientId: string; lines: DraftPart[]; note: string; photos: OutboxFile[] }>({ clientId: newClientId(), lines: [], note: '', photos: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [prError, setPrError] = useState<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    void loadDraft(services.db, 'fault', id).then((d) => {
      loaded.current = true;
      setDraft(d);
    });
  }, [services.db, id]);
  useEffect(() => {
    if (draft && loaded.current) void saveDraft(services.db, 'fault', id, draft);
  }, [draft, services.db, id]);

  const v = p.data;
  const f = v?.pkg?.faults.find((x) => x.id === id);
  if (!v || !draft || !f) return <Screen>{p.isLoading || !draft ? null : <Empty text={t('field.fault.notInPackage')} />}</Screen>;
  const e = v.elevator(f.elevatorId);
  const b = e ? v.building(e.buildingId) : undefined;
  const rules = v.pkg!.templates.maintenanceRules;
  const mine = (ob.data ?? []).filter((o) => o.refId === id && o.status !== 'UNPROCESSED');
  const departed = !!f.departedAt || mine.some((o) => o.path.endsWith('/depart'));
  const seen = departed || !!f.seenAt || mine.some((o) => o.path.endsWith('/seen'));
  const arrived = f.status === 'IN_PROGRESS' || (mine.some((o) => o.action === 'FAULT_ARRIVE') && !starting);
  const partRequests = (ob.data ?? []).filter((o) => o.refId === id && o.action === 'FAULT_PART_REQUEST').reverse();
  const closing = mine.find((o) => o.action === 'FAULT_COMPLETE');
  const label = `${f.number}`;
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const complete = async () => {
    setError(null);
    if (!draft.runState || !draft.cause) return setError(t('field.fault.needChoices'));
    if (!draft.managerInformed) return setError(t('field.maintenance.managerRequired'));
    setBusy(true);
    try {
      const item = await completeFault(services.outbox, id, label, draft);
      await clearDraft(services.db, 'fault', id);
      await submit(item, { title: t('field.fault.title') });
      router.back();
    } finally {
      setBusy(false);
    }
  };

  const sendParts = async () => {
    setPrError(null);
    if (!pr.lines.some((l) => l.name.trim() && l.quantity > 0)) return setPrError(t('field.fault.partsRequired'));
    setPrBusy(true);
    try {
      const item = await requestParts(services.outbox, id, `${label} · ${t('field.fault.partRequest')}`, pr.clientId, pr.lines, pr.note, pr.photos);
      setPr({ clientId: newClientId(), lines: [], note: '', photos: [] });
      await submit(item, { title: t('field.fault.partRequest'), sentText: t('field.fault.partRequestSent') });
    } finally {
      setPrBusy(false);
    }
  };

  return (
    <Screen testID="fault-screen">
      <Stack.Screen options={{ title: f.number }} />
      <Card tone={f.trapped ? 'danger' : undefined}>
        <Row wrap>
          <P bold>{f.number}</P>
          {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
          <Badge tone="brand" label={arrived ? tf('status.IN_PROGRESS') : departed && f.status === 'ASSIGNED' ? t('field.fault.onTheWay') : tf(`status.${f.status}`)} />
          {f.awaitingParts && <Badge tone="warning" label={t('field.awaitingParts')} />}
        </Row>
        <P small>{elevatorTitle(e, b)}</P>
        <P small muted>{addressOf(b)}</P>
        {f.description ? <P>{f.description}</P> : null}
        <P small muted>{dateTime(f.createdAt, locale)}</P>
        <Row wrap>
          {b?.managerPhone ? <Button small variant="secondary" title={`${t('common.call')} ${b.managerName ?? ''}`} onPress={() => void Linking.openURL(`tel:${b.managerPhone}`)} /> : null}
        </Row>
      </Card>

      <RejectionBanner refId={id} />

      {closing ? (
        <Banner tone="success" text={t('common.queued')} />
      ) : !arrived ? (
        <>
          {!seen && f.status === 'ASSIGNED' && (
            <Button
              variant="secondary"
              title={t('field.fault.seen')}
              onPress={() => void seenFault(services.outbox, id, `${label} · ${t('field.fault.seen')}`).then((item) => submit(item, { title: t('field.fault.seen'), alert: false }))}
              testID="fault-seen"
            />
          )}
          {seen && !departed && f.status === 'ASSIGNED' && f.seenAt ? <P small muted>{t('field.fault.seenAt', { time: dateTime(f.seenAt, locale) })}</P> : null}
          {!departed && f.status === 'ASSIGNED' && (
            <Button
              variant="secondary"
              title={t('field.fault.depart')}
              onPress={() => void departFault(services.outbox, id, `${label} · ${t('field.fault.depart')}`).then((item) => submit(item, { title: t('field.fault.depart'), alert: false }))}
              testID="fault-depart"
            />
          )}
          <SiteStart
            testID="arrive-fault"
            title={t('field.fault.arrive')}
            method={method === 'QR' ? 'QR' : 'MANUAL'}
            qrRequired={rules.qrRequired}
            locationRequired={rules.locationRequired}
            canSkipQr={canSkipQr}
            building={b}
            locationRef={{ type: 'fault', id }}
            onStart={async (a) => {
              setStarting(true);
              try {
                const item = await arriveFault(services.outbox, { faultId: id, code: code ?? e?.code ?? '', label: `${label} · ${t('field.fault.arrive')}`, ...a });
                await submit(item, { title: t('field.fault.arrive'), alert: false });
              } finally {
                setStarting(false);
              }
            }}
          />
        </>
      ) : (
        <>
          <H2>{t('field.fault.faultyItems')}</H2>
          <FaultyItemsEditor checklist={v.pkg!.templates.faultChecklist} value={draft.faultyItems} onChange={(faultyItems) => set({ faultyItems })} />
          <H2>{t('field.fault.runState')}</H2>
          <Segmented<RunState> testID="run-state" value={draft.runState} options={RUN_STATES.map((r) => ({ value: r, label: tf(`runState.${r}`), tone: r === 'WORKING' ? 'success' : r === 'NOT_WORKING' ? 'danger' : 'warning' }))} onChange={(runState) => set({ runState })} />
          <H2>{t('field.fault.cause')}</H2>
          <Segmented<FaultCause> testID="cause" value={draft.cause} options={FAULT_CAUSES.map((c) => ({ value: c, label: tf(`cause.${c}`) }))} onChange={(cause) => set({ cause })} />
          <H2>{t('field.fault.partRequest')}</H2>
          <Card>
            <P small muted>{t('field.fault.partRequestHint')}</P>
            <PartsEditor parts={pr.lines} onChange={(lines) => setPr({ ...pr, lines })} catalog={v.catalog?.items ?? []} />
            <Field label={t('field.fault.partRequestNote')} multiline value={pr.note} onChangeText={(note) => setPr({ ...pr, note })} />
            <PhotoStrip
              photos={pr.photos}
              max={PHOTO_MAX}
              onAdd={async () => {
                const file = await takePhoto(services.files, pr.clientId, 'photos', pr.photos.length);
                if (file) setPr((x) => ({ ...x, photos: [...x.photos, file] }));
              }}
              onRemove={(i) => setPr({ ...pr, photos: pr.photos.filter((_, j) => j !== i) })}
            />
            {prError && <Banner tone="danger" text={prError} />}
            <Button title={t('field.fault.partRequestSend')} loading={prBusy} onPress={() => void sendParts()} testID="send-parts" />
            {partRequests.length > 0 && (
              <>
                <P small bold>{t('field.fault.sentRequests')}</P>
                {partRequests.map((o) => (
                  <Row key={o.clientId} wrap>
                    <P small>{dateTime(o.createdAt, locale)}</P>
                    <Badge label={to(`status.${o.status}`)} tone={o.status === 'UNPROCESSED' ? 'danger' : o.status === 'SENT' ? 'success' : 'muted'} />
                    {f.awaitingParts && o.status === 'SENT' ? <Badge tone="warning" label={t('field.awaitingParts')} /> : null}
                  </Row>
                ))}
              </>
            )}
          </Card>
          <H2>{t('field.maintenance.parts')}</H2>
          <PartsEditor parts={draft.parts} onChange={(parts) => set({ parts })} catalog={v.catalog?.items ?? []} />
          <Field label={t('field.maintenance.note')} multiline value={draft.note} onChangeText={(note) => set({ note })} />
          <PhotoStrip
            photos={draft.photos}
            max={PHOTO_MAX}
            onAdd={async () => {
              const file = await takePhoto(services.files, draft.clientId, 'photos', draft.photos.length);
              if (file) set({ photos: [...draft.photos, file] });
            }}
            onRemove={(i) => set({ photos: draft.photos.filter((_, j) => j !== i) })}
          />
          <Field label={t('field.maintenance.signerName')} value={draft.signerName} onChangeText={(signerName) => set({ signerName })} />
          <Check label={t('field.maintenance.managerInformed')} value={draft.managerInformed} onChange={(managerInformed) => set({ managerInformed })} />
          {f.awaitingParts && <Check label={t('field.fault.closeWithPendingParts')} value={draft.closeWithPendingParts} onChange={(closeWithPendingParts) => set({ closeWithPendingParts })} />}
          {error && <Banner tone="danger" text={error} />}
          <Button testID="complete-fault" variant="success" title={t('field.fault.complete')} loading={busy} onPress={() => void complete()} />

          {f.awaitingParts && (
            <Button
              variant="secondary"
              title={t('field.fault.leaveSite')}
              onPress={() => void leaveSite(services.outbox, id, `${label} · ${t('field.fault.leaveSite')}`).then((item) => submit(item, { title: t('field.fault.leaveSite') }))}
            />
          )}
        </>
      )}
    </Screen>
  );
}
