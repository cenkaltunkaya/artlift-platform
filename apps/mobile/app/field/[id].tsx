import { codeFromQr, unansweredItems } from '@artlift/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { ChecklistEditor } from '../../src/components/checklist';
import { MissingRecord } from '../../src/components/missing-record';
import { PartsEditor } from '../../src/components/parts-editor';
import { PhotoStrip } from '../../src/components/photo-strip';
import { SignaturePad } from '../../src/components/signature-pad';
import { SiteStart } from '../../src/components/site-start';
import { RejectionBanner, useSubmit } from '../../src/components/submit-feedback';
import { completeMaintenance, startMaintenance } from '../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../src/field/data';
import { clearDraft, emptyDraft, loadDraft, saveDraft, type Draft } from '../../src/field/drafts';
import { completionProblems, directionsUrl, formatPhone, pickNextMaintenance, qrMatches, restOk, withAbsentGroups, type CompletionProblem } from '../../src/field/maintenance-form';
import { takePhoto } from '../../src/field/photos';
import { QrScanSheet } from '../../src/field/qr-scan-sheet';
import { redLabelBlocks } from '../../src/field/today';
import { signatureFile } from '../../src/field/signature-file';
import { hasInk } from '../../src/lib/signature-png';
import { useKeyboardScroll } from '../../src/ui/keyboard';
import { T, useColors } from '../../src/ui/theme';
import { Badge, Banner, Button, Card, Check, CONTENT_MAX_WIDTH, Empty, Field, H2, P, Row, Screen } from '../../src/ui/kit';

const PHOTO_MAX = 3;

/**
 * Bakım formu, web saha ekranıyla eşit (apps/web/src/app/(panel)/field/[id]/page.tsx): başlat (QR/kod + konum) →
 * gruplu kontrol listesi ("Kalan N madde uygun", "Eksik maddeye git"), parça (araçtakiler, – 1 +), foto, not,
 * yönetici bilgisi + parmakla imza → alta yapışık "Bakımı tamamla" → "Sıradaki bakım". Çekimsiz çalışır; taslak telefonda.
 *
 * Başlatma (saha incelemesi 19.12, 2c/2d): QR ile gelindiyse (asansör kartı) ikinci "Başlat" istenmez, kendiliğinden
 * başlar. Listeden gelindiyse "QR okut" bu ekranda kamerayı açar; doğru etiket okununca bakım kendiliğinden başlar.
 * `scan=1` ile açılırsa kamera hemen açılır ("Sıradaki bakım → QR ile başla").
 */
export default function MaintenanceScreen() {
  const { id, method, code, scan } = useLocalSearchParams<{ id: string; method?: string; code?: string; scan?: string }>();
  const { services, session } = useApp();
  const submit = useSubmit();
  const c = useColors();
  const canSkipQr = session.status === 'signedIn' && session.me.permissions.includes('maintenance.skip_qr');
  const canCollect = session.status === 'signedIn' && session.me.permissions.includes('payment.collect');
  // Başlatma gönderilirken form açılmaz: sonuç (kabul/ret) gelene kadar başlatma bloğu ve yazılan gerekçe yerinde kalır.
  const [starting, setStarting] = useState(false);
  const t = useTranslations('mobile');
  const tn = useTranslations('mobile.field.mobileMaintenance');
  const errors = useTranslations('errors');
  const tf = useTranslations('field.form');
  const tx = useTranslations('field.next');
  const tm = useTranslations('maintenance.status');
  const p = usePackage();
  const ob = useOutbox();
  const [stored, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  // Başlatma yöntemi: asansör kartından (QR/kod) gelindiyse parametreden; bu ekranda QR okutulunca QR.
  const [via, setVia] = useState<{ method: 'QR' | 'MANUAL'; code: string } | null>(() => (method ? { method: method === 'QR' ? 'QR' : 'MANUAL', code: code ?? '' } : null));
  // Kendiliğinden başlatma yalnız bir kez denenir (ret olursa blok yeniden açılır, tekrar denenmez).
  const [auto, setAuto] = useState(method === 'QR');
  const [startKey, setStartKey] = useState(0);
  const [scanOpen, setScanOpen] = useState(scan === '1');
  const [scanError, setScanError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [justCompleted, setJustCompleted] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  // mobil-07: klavye açılınca formun altındaki alanlar (not, imzalayan, gerekçe) görünür kalır.
  const kb = useKeyboardScroll(scroll);
  const checklistY = useRef(0);
  const loaded = useRef(false);

  useEffect(() => {
    void loadDraft(services.db, 'maintenance', id).then((d) => {
      loaded.current = true;
      setDraft(d);
    });
  }, [services.db, id]);
  // "Sıradaki bakım → QR ile başla" aynı ekranı yeni bakımla açar; ekran yeniden kullanılırsa da kamera açılsın.
  useEffect(() => {
    setJustCompleted(false);
    if (scan === '1') setScanOpen(true);
  }, [id, scan]);
  useEffect(() => {
    if (stored && loaded.current && !justCompleted) void saveDraft(services.db, 'maintenance', id, stored);
  }, [stored, services.db, id, justCompleted]);

  const v = p.data;
  const m = v?.pkg?.maintenances.find((x) => x.id === id);
  if (!v || !m || !stored) return <Screen>{!v || m ? null : <MissingRecord text={t('common.notInPackage')} loading={p.isLoading} />}</Screen>;
  const pkg = v.pkg!;
  const e = v.elevator(m.elevatorId);
  const b = e ? v.building(e.buildingId) : undefined;
  const rules = pkg.templates.maintenanceRules;
  const mine = (ob.data ?? []).filter((o) => o.refId === id);
  const startQueued = mine.some((o) => o.action === 'MAINTENANCE_START' && o.status !== 'UNPROCESSED');
  const completeQueued = mine.find((o) => o.action === 'MAINTENANCE_COMPLETE' && o.status !== 'UNPROCESSED');
  const started = m.status === 'IN_PROGRESS' || (startQueued && !starting);
  const done = m.status === 'COMPLETED' || !!completeQueued;
  const label = `${e?.code ?? ''} ${t('field.maintenance.title').toLocaleLowerCase('tr')}`;
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const checklist = pkg.templates.maintenanceChecklist;
  // ekran-telefon-18: bu asansörde olmayan bölümler "yok" olarak hazır; taslakta yalnız teknisyenin işaretledikleri saklanır.
  const draft: Draft = { ...stored, answers: withAbsentGroups(checklist, e?.driveType, stored.answers) };
  const missing = unansweredItems(checklist, draft.answers);
  const total = checklist.reduce((a, g) => a + g.items.length, 0);
  const problems = completionProblems(checklist, draft);
  const signed = hasInk(draft.signature);
  // Asansör kartı bu asansördeki açık arızaları önce gösterir; oradan bakım seçildiyse sunucuya onay gider (web: "Yine de bakımı başlat").
  const faultsHere = pkg.faults.filter((f) => f.elevatorId === m.elevatorId && f.status !== 'RESOLVED' && f.status !== 'CANCELLED');
  const hintFor = (pr: CompletionProblem) => (pr === 'unanswered' ? tf('missing', { count: missing.length }) : pr === 'manager' ? tf('needManager') : tn('signerNeeded'));

  const onScanned = (raw: string) => {
    if (!e) return;
    if (!qrMatches(raw, e.code)) return setScanError(tn('qrWrong', { code: codeFromQr(raw), expected: e.code }));
    setScanError(null);
    setScanOpen(false);
    // QR anı bir iş anıdır: konum alınır ve "son konum" olarak hatırlanır (QR sekmesiyle aynı).
    void services.location.forAction();
    // Bu asansörde açık arıza varsa önce asansör kartı: arızaya mı bakıma mı gelindiği orada seçilir (yanlışlıkla bakım başlamasın).
    if (faultsHere.length) return router.replace({ pathname: '/field/elevators/[id]', params: { id: e.id, method: 'QR', code: e.code } });
    setVia({ method: 'QR', code: e.code });
    setAuto(true);
    setStartKey((k) => k + 1);
  };

  const finish = async () => {
    setBusy(true);
    try {
      const sig = await signatureFile(services.files, draft.clientId, draft.signature);
      const item = await completeMaintenance(services.outbox, id, label, draft, sig ? [sig] : []);
      setJustCompleted(true);
      await clearDraft(services.db, 'maintenance', id);
      scroll.current?.scrollTo({ y: 0, animated: true });
      // Sonuç beklenir: gönderildi / telefonda bekliyor / işlenemedi (sebep + ofise iletildi) açıkça söylenir.
      // Ekranda kalınır: "Sıradaki bakım" kartı gösterilir (web ile aynı).
      const r = await submit(item, { title: t('field.maintenance.title') });
      if (r.kind === 'UNPROCESSED') {
        // Sunucu kabul etmedi (sebep kırmızı bantta): yazılanlar yeni taslakta kalır. Fotoğraflar ret kaydıyla ofise gider,
        // telefondan silinir; bu yüzden taslağa taşınmaz.
        setJustCompleted(false);
        setDraft({ ...draft, clientId: emptyDraft().clientId, photos: [] });
      }
    } finally {
      setBusy(false);
    }
  };
  const complete = () => {
    setError(null);
    if (problems.length) return setError(hintFor(problems[0]!));
    if (Platform.OS === 'web') return void finish();
    Alert.alert(tf('complete'), tf('completeConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: tf('complete'), onPress: () => void finish() },
    ]);
  };

  const next = done && (completeQueued || m.performedByMe) ? pickNextMaintenance(pkg, ob.data, id, v) : undefined;
  const nextMaps = next ? directionsUrl(Platform.OS, next.building) : null;
  const showForm = started && !done;

  return (
    <SafeAreaView edges={['bottom']} style={{ flex: 1, backgroundColor: c.canvas }} testID="maintenance-screen" onLayout={kb.onLayout}>
      <Stack.Screen options={{ title: e?.code ?? t('field.maintenance.title') }} />
      <QrScanSheet visible={scanOpen} error={scanError} onCode={onScanned} onClose={() => { setScanOpen(false); setScanError(null); }} />
      <ScrollView ref={scroll} {...kb.props} contentContainerStyle={{ padding: T.space.lg, paddingBottom: (showForm ? 140 : T.space.xxl) + kb.padBottom, gap: T.space.md, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' }}>
        <Card>
          <P bold>{elevatorTitle(e, b)}</P>
          <P small muted>{addressOf(b)}</P>
          <Row wrap>
            <Badge label={completeQueued ? t('common.pendingBadge') : tm(started && m.status === 'PLANNED' ? 'IN_PROGRESS' : m.status)} tone={completeQueued ? 'warning' : 'brand'} />
          </Row>
        </Card>

        <RejectionBanner refId={id} />

        {done ? (
          <>
            <Banner tone="success" text={completeQueued ? t('common.queued') : tm('COMPLETED')} testID="maintenance-done" />
            {canCollect && <Button variant="secondary" title={t('field.mobileToday.collect')} testID="maintenance-collect" onPress={() => router.push({ pathname: '/field/payments/new', params: { maintenanceId: id } })} />}
            {next === null && (
              <Card>
                <P small muted>{tx('none')}</P>
              </Card>
            )}
            {next && (
              <Card tone="brand" testID="next-maintenance">
                <P small bold tone="brand">{tx('title', { count: next.remaining })}</P>
                <P bold>{elevatorTitle(next.elevator, next.building)}</P>
                <P small muted>{[next.building?.region, addressOf(next.building)].filter(Boolean).join(' · ')}</P>
                <Row gap={T.space.sm}>
                  {nextMaps && <Button flex variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(nextMaps)} />}
                  <Button flex title={tx('scan')} testID="next-maintenance-scan" onPress={() => router.replace({ pathname: '/field/[id]', params: { id: next.id, scan: '1' } })} />
                </Row>
              </Card>
            )}
          </>
        ) : !started && redLabelBlocks(e?.labelColor, rules) ? (
          <Banner tone="danger" text={errors('elevator_red_label')} testID="red-label-block" />
        ) : !started ? (
          <SiteStart
            key={startKey}
            testID="start-maintenance"
            title={t('field.maintenance.start')}
            method={via?.method ?? 'MANUAL'}
            qrRequired={rules.qrRequired}
            locationRequired={rules.locationRequired}
            canSkipQr={canSkipQr}
            building={b}
            locationRef={{ type: 'maintenance', id }}
            qrPermission={e ? { kind: 'MAINTENANCE', code: e.code } : undefined}
            onScan={() => {
              setScanError(null);
              setScanOpen(true);
            }}
            autoStart={auto && via?.method === 'QR'}
            onStart={async (a) => {
              setAuto(false);
              setStarting(true);
              try {
                const item = await startMaintenance(services.outbox, {
                  maintenanceId: id,
                  code: via?.code || e?.code || '',
                  label,
                  ...a,
                  confirmOpenFault: !!method && faultsHere.length > 0,
                });
                // Ret olursa üstteki kırmızı bant sebebi gösterir; telefonda beklerse form açılır (çekimsiz çalışma).
                await submit(item, { title: t('field.maintenance.title'), alert: false });
              } finally {
                setStarting(false);
              }
            }}
          />
        ) : (
          <>
            <P small muted>{t('field.maintenance.draftSaved')}</P>
            <View onLayout={(ev) => (checklistY.current = ev.nativeEvent.layout.y)} style={{ gap: T.space.sm }}>
              <H2 right={<P small tone={missing.length ? undefined : 'success'} muted={!!missing.length}>{tf('progress', { done: total - missing.length, total })}</P>}>
                {t('field.maintenance.checklist')}
              </H2>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.line, overflow: 'hidden' }}>
                <View style={{ height: 6, width: `${total ? ((total - missing.length) / total) * 100 : 0}%`, backgroundColor: c.success }} />
              </View>
              {missing.length > 0 && (
                // Web ile aynı: önce kalanların hepsi uygun, sonra yalnız istisnalar işaretlenir. Yalnız boş maddeleri doldurur.
                <Row gap={T.space.sm}>
                  <Button flex variant="secondary" testID="rest-ok" title={`✓ ${tf('restOk', { count: missing.length })}`} onPress={() => set({ answers: restOk(checklist, draft.answers) })} />
                  <Button flex variant="secondary" testID="goto-missing" title={tf('gotoMissing')} onPress={() => setReveal({ id: missing[0]!, n: Date.now() })} />
                </Row>
              )}
              <ChecklistEditor
                checklist={checklist}
                answers={draft.answers}
                onChange={(answers) => set({ answers })}
                reveal={reveal}
                onScrollTo={(y) => scroll.current?.scrollTo({ y: Math.max(0, checklistY.current + y - 120), animated: true })}
              />
            </View>

            <H2>{t('field.maintenance.parts')}</H2>
            <P small muted>{tf('partsHint')}</P>
            <PartsEditor parts={draft.parts} onChange={(parts) => set({ parts })} catalog={v.catalog?.items ?? []} stock={pkg.vehicleStock} elevatorId={m.elevatorId} />

            <PhotoStrip
              photos={draft.photos}
              max={PHOTO_MAX}
              busy={photoBusy}
              onAdd={async () => {
                setPhotoBusy(true);
                try {
                  const f = await takePhoto(services.files, draft.clientId, 'photos', draft.photos.length);
                  if (f) set({ photos: [...draft.photos, f] });
                } finally {
                  setPhotoBusy(false);
                }
              }}
              onRemove={(i) => {
                const f = draft.photos[i];
                if (f) void services.files.removeFile(f.uri);
                set({ photos: draft.photos.filter((_, j) => j !== i) });
              }}
            />
            <Field label={t('field.maintenance.note')} placeholder={tf('notePlaceholder')} multiline value={draft.note} onChangeText={(note) => set({ note })} />

            <Card>
              <P bold>{tf('manager')}</P>
              <P small muted>{tf('managerHint')}</P>
              {b?.managerPhone ? (
                <Button variant="secondary" title={tn('managerCall', { who: `${b.managerName ? `${b.managerName} · ` : ''}${formatPhone(b.managerPhone)}` })} onPress={() => void Linking.openURL(`tel:${b.managerPhone}`)} />
              ) : (
                <P small muted>{tf('noManagerPhone')}</P>
              )}
              <Check testID="manager-informed" label={t('field.maintenance.managerInformed')} value={draft.managerInformed} onChange={(managerInformed) => set({ managerInformed })} />
              <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: T.space.md, gap: T.space.sm }}>
                <P small bold>{tf('signatureOptional')}</P>
                <Field
                  label={tf('signerName')}
                  value={draft.signerName}
                  onChangeText={(signerName) => set({ signerName })}
                  autoComplete="off"
                  error={problems.includes('signerName') ? tn('signerNeeded') : null}
                  testID="signer-name"
                />
                <SignaturePad testID="signature-pad" label={tf('signature')} value={draft.signature} onChange={(signature) => set({ signature })} />
                {!signed && (
                  <>
                    <P small muted>{tf('unsignedSms')}</P>
                    <Field
                      label={t('field.maintenance.signatureMissingReason')}
                      hint={tn('reasonHint')}
                      value={draft.signatureMissingReason}
                      onChangeText={(signatureMissingReason) => set({ signatureMissingReason })}
                      testID="signature-missing-reason"
                    />
                  </>
                )}
              </View>
            </Card>
            {error && <Banner tone="danger" text={error} />}
          </>
        )}
      </ScrollView>

      {showForm && (
        // Alta yapışık "Bakımı tamamla" (web CompleteBar): hazır değilse ne eksik olduğunu söyler.
        <View style={{ borderTopWidth: 1, borderColor: c.line, backgroundColor: c.surface, paddingHorizontal: T.space.lg, paddingVertical: T.space.sm, gap: T.space.xs }} testID="complete-bar">
          {problems.length > 0 && (
            <P small muted>
              {hintFor(problems[0]!)}
            </P>
          )}
          <Button testID="complete-maintenance" variant="success" title={t('field.maintenance.complete')} loading={busy} disabled={problems.length > 0} onPress={complete} />
        </View>
      )}
    </SafeAreaView>
  );
}
