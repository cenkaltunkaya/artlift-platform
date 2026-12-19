import { unansweredItems } from '@artlift/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../src/app-state';
import { ChecklistEditor } from '../../src/components/checklist';
import { PartsEditor } from '../../src/components/parts-editor';
import { PhotoStrip } from '../../src/components/photo-strip';
import { SiteStart } from '../../src/components/site-start';
import { RejectionBanner, useSubmit } from '../../src/components/submit-feedback';
import { completeMaintenance, startMaintenance } from '../../src/field/actions';
import { addressOf, elevatorTitle, useOutbox, usePackage } from '../../src/field/data';
import { clearDraft, loadDraft, saveDraft, type Draft } from '../../src/field/drafts';
import { takePhoto } from '../../src/field/photos';
import { T } from '../../src/ui/theme';
import { Badge, Banner, Button, Card, Check, Empty, Field, H2, P, Row, Screen } from '../../src/ui/kit';

const PHOTO_MAX = 3;

/** Bakım formu: başlat (QR/kod + konum) → kontrol listesi, parça, not, foto, yönetici bilgisi → tamamla. Çekimsiz çalışır. */
export default function MaintenanceScreen() {
  const { id, method, code } = useLocalSearchParams<{ id: string; method?: string; code?: string }>();
  const { services, session } = useApp();
  const submit = useSubmit();
  const canSkipQr = session.status === 'signedIn' && session.me.permissions.includes('maintenance.skip_qr');
  // Başlatma gönderilirken form açılmaz: sonuç (kabul/ret) gelene kadar başlatma bloğu ve yazılan gerekçe yerinde kalır.
  const [starting, setStarting] = useState(false);
  const t = useTranslations('mobile');
  const tm = useTranslations('maintenance.status');
  const p = usePackage();
  const ob = useOutbox();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    void loadDraft(services.db, 'maintenance', id).then((d) => {
      loaded.current = true;
      setDraft(d);
    });
  }, [services.db, id]);
  useEffect(() => {
    if (draft && loaded.current) void saveDraft(services.db, 'maintenance', id, draft);
  }, [draft, services.db, id]);

  const v = p.data;
  const m = v?.pkg?.maintenances.find((x) => x.id === id);
  if (!v || !m || !draft) return <Screen>{p.isLoading ? null : <Empty text={t('common.notInPackage')} />}</Screen>;
  const e = v.elevator(m.elevatorId);
  const b = e ? v.building(e.buildingId) : undefined;
  const rules = v.pkg!.templates.maintenanceRules;
  const mine = (ob.data ?? []).filter((o) => o.refId === id);
  const startQueued = mine.some((o) => o.action === 'MAINTENANCE_START' && o.status !== 'UNPROCESSED');
  const completeQueued = mine.find((o) => o.action === 'MAINTENANCE_COMPLETE' && o.status !== 'UNPROCESSED');
  const started = m.status === 'IN_PROGRESS' || (startQueued && !starting);
  const label = `${e?.code ?? ''} ${t('field.maintenance.title').toLocaleLowerCase('tr')}`;
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const checklist = v.pkg!.templates.maintenanceChecklist;
  const missing = unansweredItems(checklist, draft.answers);

  const complete = async () => {
    setError(null);
    if (missing.length) return setError(t('field.maintenance.unanswered', { count: missing.length }));
    if (!draft.managerInformed) return setError(t('field.maintenance.managerRequired'));
    setBusy(true);
    try {
      const item = await completeMaintenance(services.outbox, id, label, draft);
      await clearDraft(services.db, 'maintenance', id);
      // Sonuç beklenir: gönderildi / telefonda bekliyor / işlenemedi (sebep + ofise iletildi) açıkça söylenir.
      await submit(item, { title: t('field.maintenance.title') });
      router.back();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="maintenance-screen">
      <Stack.Screen options={{ title: e?.code ?? t('field.maintenance.title') }} />
      <Card>
        <P bold>{elevatorTitle(e, b)}</P>
        <P small muted>{addressOf(b)}</P>
        <Row wrap>
          <Badge label={completeQueued ? t('common.pendingBadge') : tm(started && m.status === 'PLANNED' ? 'IN_PROGRESS' : m.status)} tone={completeQueued ? 'warning' : 'brand'} />
        </Row>
      </Card>

      <RejectionBanner refId={id} />

      {m.status === 'COMPLETED' || completeQueued ? (
        <Banner tone="success" text={completeQueued ? t('common.queued') : tm('COMPLETED')} />
      ) : !started ? (
        <SiteStart
          testID="start-maintenance"
          title={t('field.maintenance.start')}
          method={method === 'QR' ? 'QR' : 'MANUAL'}
          qrRequired={rules.qrRequired}
          locationRequired={rules.locationRequired}
          canSkipQr={canSkipQr}
          building={b}
          locationRef={{ type: 'maintenance', id }}
          onStart={async (a) => {
            setStarting(true);
            try {
              const item = await startMaintenance(services.outbox, { maintenanceId: id, code: code ?? e?.code ?? '', label, ...a });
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
          <H2
            right={
              <Button
                small
                variant="ghost"
                title={t('field.maintenance.allOk')}
                onPress={() => set({ answers: Object.fromEntries(checklist.flatMap((g) => g.items.map((i) => [i.id, draft.answers[i.id] ?? 'OK']))) })}
              />
            }
          >
            {t('field.maintenance.checklist')}
          </H2>
          <ChecklistEditor checklist={checklist} answers={draft.answers} onChange={(answers) => set({ answers })} />
          <H2>{t('field.maintenance.parts')}</H2>
          <PartsEditor parts={draft.parts} onChange={(parts) => set({ parts })} catalog={v.catalog?.items ?? []} />
          <Field label={t('field.maintenance.note')} multiline value={draft.note} onChangeText={(note) => set({ note })} />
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
          <Field label={t('field.maintenance.signerName')} value={draft.signerName} onChangeText={(signerName) => set({ signerName })} />
          <Field label={t('field.maintenance.signatureMissingReason')} value={draft.signatureMissingReason} onChangeText={(signatureMissingReason) => set({ signatureMissingReason })} />
          <Check testID="manager-informed" label={t('field.maintenance.managerInformed')} value={draft.managerInformed} onChange={(managerInformed) => set({ managerInformed })} />
          {error && <Banner tone="danger" text={error} />}
          <View style={{ marginTop: T.space.sm }}>
            <Button testID="complete-maintenance" variant="success" title={t('field.maintenance.complete')} loading={busy} onPress={() => void complete()} />
          </View>
        </>
      )}
    </Screen>
  );
}
