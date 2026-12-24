import { FAULT_CAUSES, formatPhone, RUN_STATES, type FaultCause, type RunState } from '@artlift/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { FaultyItemsEditor } from '../../../src/components/checklist';
import { MissingRecord } from '../../../src/components/missing-record';
import { PartsEditor } from '../../../src/components/parts-editor';
import { PhotoStrip } from '../../../src/components/photo-strip';
import { SignaturePad } from '../../../src/components/signature-pad';
import { SiteStart } from '../../../src/components/site-start';
import { RejectionBanner, useSubmit } from '../../../src/components/submit-feedback';
import { arriveFault, completeFault, departFault, leaveSite, requestParts, rescueFault, seenFault, withdrawPartRequest } from '../../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../../src/field/data';
import { draftAfterRejection, isRejected } from '../../../src/field/draft-restore';
import { clearDraft, loadDraft, saveDraft, withApprovedParts, type Draft, type DraftPart } from '../../../src/field/drafts';
import {
  closedLocally,
  effectiveOps,
  faultContacts,
  hasOpenPartRequest,
  hasPendingApproval,
  onSiteElsewhere,
  onSiteNow,
  partsRejected,
  queuedPartRequests,
  withdrawnIds,
} from '../../../src/field/fault-site';
import { Collapsible, confirmThen, ContactRows, PartRequestList, SiteConflictCard } from '../../../src/field/fault-ui';
import { parsePartRequestDraft, partRequestKey, serializePartRequestDraft } from '../../../src/field/part-request-draft';
import { takePhoto } from '../../../src/field/photos';
import { signatureFile } from '../../../src/field/signature-file';
import { useLocale } from '../../../src/i18n';
import { newClientId } from '../../../src/lib/ids';
import { hasInk } from '../../../src/lib/signature-png';
import { dateTime } from '../../../src/lib/time';
import type { OutboxFile } from '../../../src/offline/types';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Check, Empty, Field, H2, P, Row, Screen, Segmented } from '../../../src/ui/kit';

const PHOTO_MAX = 3;

/**
 * Arıza: yola çıktım → varış (QR + konum) → form / acil parça talebi / sonra döneceğim → kapat. Çekimsiz çalışır.
 * Tur 6 (web saha arıza ekranıyla eşitlik): bildiren + telefon, sunucudaki parça talepleri ("Geri çek"), "Sonra döneceğim"
 * üstte, zorunlu seçimler maddelerden önce, maddeler kapanır, parmakla imza (ad imzanın üstünde), başka arızada sahada
 * uyarısı, kapatılan arızada "AR-… kapatıldı".
 */
export default function FaultScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const { services, session } = useApp();
  const submit = useSubmit();
  const canSkipQr = session.status === 'signedIn' && session.me.permissions.includes('maintenance.skip_qr');
  const canCollect = session.status === 'signedIn' && session.me.permissions.includes('payment.collect');
  const [starting, setStarting] = useState(false);
  const t = useTranslations('mobile');
  const tm = useTranslations('mobile.field.mobileFault');
  const tf = useTranslations('faults');
  const tp = useTranslations('partRequests.field');
  const tform = useTranslations('field.form');
  const { locale } = useLocale();
  const p = usePackage();
  const ob = useOutbox();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pr, setPr] = useState<{ clientId: string; lines: DraftPart[]; note: string; photos: OutboxFile[] }>({ clientId: newClientId(), lines: [], note: '', photos: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [prError, setPrError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchedText, setSwitchedText] = useState<string | null>(null);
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
  // mobil-26 (3): yarım parça talebi de telefonda saklanır (ekrandan çıkınca kaybolmaz).
  const prLoaded = useRef(false);
  useEffect(() => {
    void services.db.getMeta(partRequestKey(id)).then((raw) => {
      if (raw) {
        const saved = parsePartRequestDraft<DraftPart, OutboxFile>(raw, newClientId());
        setPr(saved);
        setComposing(true);
      }
      prLoaded.current = true;
    });
  }, [services.db, id]);
  useEffect(() => {
    if (prLoaded.current) void services.db.setMeta(partRequestKey(id), serializePartRequestDraft(pr));
  }, [pr, services.db, id]);

  // Ar-Ge tur 6 kalanları: onaylanan parçalar kapanış formuna hazır gelir (her onay bir kez; paket yenilenince yenisi).
  const approved = p.data?.pkg?.faults.find((x) => x.id === id)?.approvedParts;
  const approvedKey = (approved ?? []).map((a) => a.partRequestId).join(',');
  const draftReady = draft !== null;
  useEffect(() => {
    if (draftReady) setDraft((d) => (d ? withApprovedParts(d, approved) : d));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onay kimlikleri değişince
  }, [approvedKey, draftReady]);

  const v = p.data;
  const f = v?.pkg?.faults.find((x) => x.id === id);
  if (!v || !draft) return <Screen>{null}</Screen>;
  if (!f) {
    // Bildirimden / başka yerden gelindi, arıza paketten çıkmış: telefondan kapatıldıysa olumlu ekran.
    const closed = closedLocally(ob.data, id);
    if (closed)
      return (
        <Screen testID="fault-closed">
          <Stack.Screen options={{ title: closed.number }} />
          <Card tone="brand">
            <P bold tone="success">
              {tm('closedTitle', { number: closed.number })}
            </P>
            <P small muted>
              {closed.sent ? tm('closedSent') : tm('closedQueued')}
            </P>
          </Card>
          <Button title={tm('backToday')} onPress={() => router.replace('/field')} testID="back-today" />
        </Screen>
      );
    return (
      <Screen>
        <RejectionBanner refId={id} />
        <MissingRecord text={t('field.fault.notInPackage')} loading={p.isLoading} />
      </Screen>
    );
  }

  const pkg = v.pkg!;
  const e = v.elevator(f.elevatorId);
  const b = e ? v.building(e.buildingId) : undefined;
  const rules = pkg.templates.maintenanceRules;
  const mine = (ob.data ?? []).filter((o) => o.refId === id && o.status !== 'UNPROCESSED');
  const ops = effectiveOps(ob.data, pkg.generatedAt);
  const departed = !!f.departedAt || mine.some((o) => o.path.endsWith('/depart'));
  const seen = departed || !!f.seenAt || mine.some((o) => o.path.endsWith('/seen'));
  const leftLocally = ops.some((o) => o.refId === id && o.path.endsWith('/leave-site'));
  // Varış / "Sonra döneceğim" kuyruk sırasıyla uygulanır; varış gönderilirken başlatma bloğu görünür kalır.
  const arrived = onSiteNow(f, ops) && !(starting && f.status !== 'IN_PROGRESS');
  const closing = mine.find((o) => o.action === 'FAULT_COMPLETE');
  const conflict = !arrived && !closing ? onSiteElsewhere(pkg, ob.data, id) : null;
  const requests = f.partRequests ?? [];
  const queued = queuedPartRequests(ops, id);
  const withdrawn = withdrawnIds(ops);
  const openReq = hasOpenPartRequest(f, ops);
  const pendingApproval = hasPendingApproval(f, ops);
  const rejected = partsRejected(f);
  const contacts = faultContacts(f, b);
  const label = `${f.number}`;
  // Yolcular kurtarıldı: sunucudaki an ya da kuyruktaki kaydın anı (çekimsizde de hemen görünür).
  const rescueOp = mine.find((o) => o.path.endsWith('/rescued'));
  const rescuedAt = f.rescuedAt ?? (rescueOp ? ((rescueOp.body as { at?: string }).at ?? rescueOp.createdAt) : null);
  const canRescue = f.trapped && !rescuedAt && f.status !== 'RESOLVED' && f.status !== 'CANCELLED' && !closing;
  const rescue = () =>
    confirmThen(tm('rescue'), tm('rescueConfirm'), tm('rescue'), t('common.cancel'), () => {
      void rescueFault(services.outbox, id, `${label} · ${tm('rescue')}`).then((item) => submit(item, { title: tm('rescue'), sentText: tm('rescueSent') }));
    });
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const left = !!f.leftSiteAt || leftLocally;
  const statusLabel = arrived
    ? tf('status.IN_PROGRESS')
    : f.status === 'IN_PROGRESS' || left
      ? tf('status.ASSIGNED')
      : departed && f.status === 'ASSIGNED'
        ? t('field.fault.onTheWay')
        : tf(`status.${f.status}`);
  const maps = b && b.latitude !== null && b.longitude !== null ? `https://www.google.com/maps/dir/?api=1&destination=${b.latitude},${b.longitude}` : null;
  const signed = hasInk(draft.signature);

  // mobil-09: bakım formu gibi davranır: önce kısa onay; sonuç beklenir, ret gelirse yazılanlar geri yüklenir ve ekranda kalınır.
  const finish = async () => {
    setBusy(true);
    try {
      const sig = signed ? await signatureFile(services.files, draft.clientId, draft.signature) : null;
      const item = await completeFault(services.outbox, id, label, { ...draft, closeWithPendingParts: pendingApproval && draft.closeWithPendingParts }, sig ? [sig] : []);
      await clearDraft(services.db, 'fault', id);
      const r = await submit(item, { title: t('field.fault.title') });
      if (isRejected(r)) {
        setDraft(draftAfterRejection(draft, newClientId()));
        setError(t('field.fault.rejectedKept'));
        return;
      }
      router.back();
    } finally {
      setBusy(false);
    }
  };
  const complete = () => {
    setError(null);
    if (!draft.runState || !draft.cause) return setError(t('field.fault.needChoices'));
    if (rejected && draft.note.trim().length < 3) return setError(tp('rejectedNote'));
    if (signed && draft.signerName.trim().length < 2) return setError(tm('needSignerName'));
    if (!draft.managerInformed) return setError(t('field.maintenance.managerRequired'));
    if (pendingApproval && !draft.closeWithPendingParts) return setError(tp('pendingCloseText'));
    confirmThen(t('field.fault.complete'), t('field.fault.completeConfirm'), t('field.fault.complete'), t('common.cancel'), () => void finish());
  };

  const sendParts = async () => {
    setPrError(null);
    if (!pr.lines.some((l) => l.name.trim() && l.quantity > 0)) return setPrError(t('field.fault.partsRequired'));
    setPrBusy(true);
    try {
      const item = await requestParts(services.outbox, id, `${label} · ${t('field.fault.partRequest')}`, pr.clientId, pr.lines, pr.note, pr.photos);
      setPr({ clientId: newClientId(), lines: [], note: '', photos: [] });
      setComposing(false);
      await submit(item, { title: t('field.fault.partRequest'), sentText: t('field.fault.partRequestSent') });
    } finally {
      setPrBusy(false);
    }
  };

  const leave = () =>
    confirmThen(tp('leave'), tp('leaveConfirm'), tp('leave'), t('common.cancel'), () => {
      void leaveSite(services.outbox, id, `${label} · ${t('field.fault.leaveSite')}`).then(async (item) => {
        await submit(item, { title: t('field.fault.leaveSite'), sentText: tp('left') });
        router.back();
      });
    });

  const withdraw = (requestId: string) =>
    confirmThen(tp('withdraw'), tp('withdrawConfirm'), tp('withdraw'), t('common.cancel'), () => {
      void withdrawPartRequest(services.outbox, id, requestId, `${label} · ${tp('withdraw')}`).then((item) => submit(item, { title: tp('withdraw'), sentText: tp('withdrawn') }));
    });

  // Hata 1: o arızada "Sonra döneceğim" kuyruğa önce girer; yola çıkılmadıysa ardından bu arızanın "Yola çıktım"ı.
  const switchHere = async () => {
    if (!conflict) return;
    setSwitching(true);
    try {
      const lv = await leaveSite(services.outbox, conflict.id, `${conflict.number} · ${t('field.fault.leaveSite')}`);
      const dep = !departed && f.status === 'ASSIGNED' ? await departFault(services.outbox, id, `${label} · ${t('field.fault.depart')}`) : null;
      const r = await submit(lv, { title: t('field.fault.leaveSite'), alert: false });
      if (dep) await submit(dep, { title: t('field.fault.depart'), alert: false });
      if (r.kind !== 'UNPROCESSED') setSwitchedText(tm('leftOther', { number: conflict.number }));
    } finally {
      setSwitching(false);
    }
  };

  const requestList =
    requests.length > 0 || queued.length > 0 ? (
      <PartRequestList requests={requests} queued={queued} withdrawn={withdrawn} canWithdraw={arrived} onWithdraw={(r) => withdraw(r.id)} />
    ) : null;

  return (
    <Screen testID="fault-screen">
      <Stack.Screen options={{ title: f.number }} />
      <Card tone={f.trapped ? 'danger' : undefined}>
        <Row wrap>
          <P bold>{f.number}</P>
          {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
          <Badge tone="brand" label={statusLabel} />
          {(f.awaitingParts || pendingApproval) && <Badge tone="warning" label={t('field.awaitingParts')} />}
        </Row>
        <P small>{elevatorTitle(e, b)}</P>
        <P small muted>
          {addressOf(b)}
        </P>
        {f.description ? <P>{f.description}</P> : null}
        <P small muted>
          {dateTime(f.createdAt, locale)}
        </P>
        <ContactRows contacts={contacts} />
        {maps ? <Button variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(maps)} /> : null}
      </Card>

      <RejectionBanner refId={id} />
      {/* Mahsur arızada yasal ve müşteri açısından en önemli bilgi: kurtarma anı (docs/01 "Ar-Ge tur 6 kalanları"). */}
      {canRescue && <Button variant="success" title={tm('rescue')} onPress={rescue} testID="fault-rescue" />}
      {f.trapped && rescuedAt ? <Banner tone="success" text={tm('rescuedAt', { time: dateTime(rescuedAt, locale) })} testID="fault-rescued" /> : null}

      {closing ? (
        <>
          <Banner tone="success" text={closing.status === 'SENT' ? tm('closedTitle', { number: f.number }) : t('common.queued')} />
          {canCollect && <Button variant="secondary" title={t('field.mobileToday.collect')} testID="fault-collect" onPress={() => router.push({ pathname: '/field/payments/new', params: { faultId: id } })} />}
        </>
      ) : !arrived ? (
        <>
          {left ? <Banner tone="brand" text={tp('leftHint')} /> : null}
          {requestList}
          {switchedText ? <Banner tone="success" text={switchedText} testID="switched" /> : null}
          {conflict ? <SiteConflictCard number={conflict.number} otherId={conflict.id} canLeave={conflict.canLeave} busy={switching} onSwitch={() => void switchHere()} /> : null}
          {!seen && f.status === 'ASSIGNED' && (
            <Button
              variant="secondary"
              title={t('field.fault.seen')}
              onPress={() => void seenFault(services.outbox, id, `${label} · ${t('field.fault.seen')}`).then((item) => submit(item, { title: t('field.fault.seen'), alert: false }))}
              testID="fault-seen"
            />
          )}
          {seen && !departed && f.status === 'ASSIGNED' && f.seenAt ? (
            <P small muted>
              {t('field.fault.seenAt', { time: dateTime(f.seenAt, locale) })}
            </P>
          ) : null}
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
            qrPermission={{ kind: 'FAULT', code: code ?? e?.code ?? '', faultId: id }}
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
          {/* Parça bekleyen arızada en sık iş: en üstte (web ile aynı). */}
          {openReq && <Button variant="secondary" title={t('field.fault.leaveSite')} onPress={leave} testID="leave-site" />}

          <H2>{tp('title')}</H2>
          {requestList}
          {composing ? (
            <Card>
              <P small muted>
                {t('field.fault.partRequestHint')}
              </P>
              <PartsEditor parts={pr.lines} onChange={(lines) => setPr({ ...pr, lines })} catalog={v.catalog?.items ?? []} elevatorId={f.elevatorId} />
              <Field label={t('field.fault.partRequestNote')} multiline value={pr.note} onChangeText={(note) => setPr({ ...pr, note })} />
              <PhotoStrip
                photos={pr.photos}
                max={PHOTO_MAX}
                onAdd={async () => {
                  const file = await takePhoto(services.files, pr.clientId, 'photos', pr.photos.length);
                  if (file) setPr((x) => ({ ...x, photos: [...x.photos, file] }));
                }}
                onRemove={(i) => {
                  // mobil-26 (3): silinen fotoğrafın dosyası da telefondan kalkar.
                  const file = pr.photos[i];
                  if (file) void services.files.removeFile(file.uri);
                  setPr({ ...pr, photos: pr.photos.filter((_, j) => j !== i) });
                }}
              />
              {prError && <Banner tone="danger" text={prError} />}
              <Button title={t('field.fault.partRequestSend')} loading={prBusy} onPress={() => void sendParts()} testID="send-parts" />
              <Button
                variant="ghost"
                title={tp('discard')}
                onPress={() => {
                  // Vazgeçilen talebin fotoğrafları ve saklanan taslağı da kalkar.
                  void services.files.remove(pr.clientId);
                  setPr({ clientId: newClientId(), lines: [], note: '', photos: [] });
                  setComposing(false);
                }}
              />
            </Card>
          ) : (
            <Button variant="secondary" title={tp('add')} onPress={() => setComposing(true)} testID="add-part-request" />
          )}

          <H2>{t('field.fault.runState')}</H2>
          <Segmented<RunState> testID="run-state" value={draft.runState} options={RUN_STATES.map((r) => ({ value: r, label: tf(`runState.${r}`), tone: r === 'WORKING' ? 'success' : r === 'NOT_WORKING' ? 'danger' : 'warning' }))} onChange={(runState) => set({ runState })} />
          <H2>{t('field.fault.cause')}</H2>
          <Segmented<FaultCause> testID="cause" value={draft.cause} options={FAULT_CAUSES.map((c) => ({ value: c, label: tf(`cause.${c}`) }))} onChange={(cause) => set({ cause })} />

          <Collapsible testID="faulty-items" title={tm('faultyItems', { count: draft.faultyItems.length })} open={itemsOpen} onToggle={() => setItemsOpen((x) => !x)}>
            <FaultyItemsEditor checklist={pkg.templates.faultChecklist} value={draft.faultyItems} onChange={(faultyItems) => set({ faultyItems })} />
          </Collapsible>

          <H2>{t('field.maintenance.parts')}</H2>
          {(f.approvedParts ?? []).length > 0 && <P small tone="success">{tm('approvedPrefilled', { count: (f.approvedParts ?? []).length })}</P>}
          <PartsEditor parts={draft.parts} onChange={(parts) => set({ parts })} catalog={v.catalog?.items ?? []} elevatorId={f.elevatorId} />
          {rejected && <Banner tone="warning" text={tp('rejectedNote')} />}
          <Field label={t('field.maintenance.note')} multiline value={draft.note} onChangeText={(note) => set({ note })} />
          <PhotoStrip
            photos={draft.photos}
            max={PHOTO_MAX}
            onAdd={async () => {
              const file = await takePhoto(services.files, draft.clientId, 'photos', draft.photos.length);
              if (file) set({ photos: [...draft.photos, file] });
            }}
            onRemove={(i) => {
              const file = draft.photos[i];
              if (file) void services.files.removeFile(file.uri);
              set({ photos: draft.photos.filter((_, j) => j !== i) });
            }}
          />

          <H2>{tform('manager')}</H2>
          <Card>
            <P small muted>
              {tform('managerHint')}
            </P>
            {b?.managerPhone ? (
              <Button variant="secondary" title={`${t('common.call')} · ${[b.managerName, formatPhone(b.managerPhone)].filter(Boolean).join(' · ')}`} onPress={() => void Linking.openURL(`tel:${b.managerPhone}`)} />
            ) : (
              <P small muted>
                {tform('noManagerPhone')}
              </P>
            )}
            <Check testID="manager-informed" label={t('field.maintenance.managerInformed')} value={draft.managerInformed} onChange={(managerInformed) => set({ managerInformed })} />
            <View style={{ gap: T.space.sm, marginTop: T.space.sm }}>
              <P bold>{tform('signatureOptional')}</P>
              <P small muted>
                {tm('signerFirst')}
              </P>
              <Field testID="signer-name" label={tform('signerName')} value={draft.signerName} onChangeText={(signerName) => set({ signerName })} autoComplete="off" />
              <SignaturePad testID="signature" label={tform('signature')} value={draft.signature} onChange={(signature) => set({ signature })} />
              {!signed ? (
                <P small muted>
                  {tform('unsignedSms')}
                </P>
              ) : null}
            </View>
          </Card>

          {pendingApproval && <Check label={t('field.fault.closeWithPendingParts')} value={draft.closeWithPendingParts} onChange={(closeWithPendingParts) => set({ closeWithPendingParts })} />}
          {error && <Banner tone="danger" text={error} />}
          <Button testID="complete-fault" variant="success" title={t('field.fault.complete')} loading={busy} onPress={complete} />
        </>
      )}
    </Screen>
  );
}
