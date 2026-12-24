import { LABEL_COLORS } from '@artlift/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { DateField } from '../../../src/components/date-field';
import { PhotoStrip } from '../../../src/components/photo-strip';
import { recordInspection } from '../../../src/field/actions';
import { elevatorTitle, usePackage } from '../../../src/field/data';
import { takePhoto } from '../../../src/field/photos';
import { newClientId } from '../../../src/lib/ids';
import { todayIso } from '../../../src/lib/time';
import type { OutboxFile } from '../../../src/offline/types';
import { Banner, Button, Card, Empty, Field, H2, P, Screen, Segmented } from '../../../src/ui/kit';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Sahadan denetim kaydı (ofis onayına düşer): tarih, etiket rengi, kuruluş, 1–5 fotoğraf. */
export default function NewInspection() {
  const { elevatorId } = useLocalSearchParams<{ elevatorId: string }>();
  const { services, flushNow } = useApp();
  const t = useTranslations('mobile.field.inspection');
  const tc = useTranslations('mobile.common');
  const tl = useTranslations('inspections.labelColor');
  const p = usePackage();
  const clientId = useMemo(() => newClientId(), []);
  const appt = p.data?.pkg?.inspectionAppointments.find((a) => a.elevatorId === elevatorId);
  const [f, setF] = useState({ inspectedOn: todayIso(), labelColor: null as string | null, validUntil: '', bodyName: appt?.bodyName ?? '', inspectorName: '', reportNo: '', note: '' });
  const [files, setFiles] = useState<OutboxFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const e = p.data?.elevator(elevatorId);
  if (!p.data || !e) return <Screen><Empty text={tc('notInPackage')} /></Screen>;
  const b = p.data.building(e.buildingId);
  const save = async () => {
    setError(null);
    if (!ISO.test(f.inspectedOn) || !f.labelColor || (f.validUntil && !ISO.test(f.validUntil))) return setError(t('dateRequired'));
    if (!files.length) return setError(t('filesRequired'));
    await recordInspection(services.outbox, clientId, `${e.code} · ${t('title')}`, { elevatorId, inspectedOn: f.inspectedOn, labelColor: f.labelColor, validUntil: f.validUntil || null, bodyName: f.bodyName, inspectorName: f.inspectorName, reportNo: f.reportNo, note: f.note }, files);
    void flushNow();
    Alert.alert(t('title'), t('done'));
    router.back();
  };
  return (
    <Screen>
      <Card>
        <P bold>{elevatorTitle(e, b)}</P>
      </Card>
      <DateField label={t('inspectedOn')} value={f.inspectedOn} onChange={(inspectedOn) => setF((x) => ({ ...x, inspectedOn }))} testID="inspected-on" />
      <H2>{t('labelColor')}</H2>
      <Segmented value={f.labelColor} options={LABEL_COLORS.filter((c) => c !== 'NONE').map((c) => ({ value: c, label: tl(c) }))} onChange={(labelColor) => setF({ ...f, labelColor })} />
      <DateField label={t('validUntil')} value={f.validUntil} onChange={(validUntil) => setF((x) => ({ ...x, validUntil }))} testID="valid-until" />
      <Field label={t('bodyName')} value={f.bodyName} onChangeText={(bodyName) => setF({ ...f, bodyName })} />
      <Field label={t('inspectorName')} value={f.inspectorName} onChangeText={(inspectorName) => setF({ ...f, inspectorName })} />
      <Field label={t('reportNo')} value={f.reportNo} onChangeText={(reportNo) => setF({ ...f, reportNo })} />
      <Field label={t('note')} multiline value={f.note} onChangeText={(note) => setF({ ...f, note })} />
      <P small bold>{t('files')}</P>
      <PhotoStrip
        photos={files}
        max={5}
        onAdd={async () => {
          const x = await takePhoto(services.files, clientId, 'files', files.length);
          if (x) setFiles((l) => [...l, x]);
        }}
        onRemove={(i) => setFiles(files.filter((_, j) => j !== i))}
      />
      {error && <Banner tone="danger" text={error} />}
      <Button title={t('save')} onPress={() => void save()} />
    </Screen>
  );
}
