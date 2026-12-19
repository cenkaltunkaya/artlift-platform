import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { useSubmit } from '../components/submit-feedback';
import { useLocale, useRejectionText } from '../i18n';
import { hhmm, todayIso } from '../lib/time';
import { Badge, Button, Card, P, Row } from '../ui/kit';
import { recordAttendance } from './actions';
import { attendanceView, type AttendanceToday } from './attendance';
import { useOutbox } from './data';

const CACHE = 'field.attendance.today';
type Cached = AttendanceToday & { fetchedAt: string };

/**
 * "Günü başlat / Günü bitir" (saha taraması 19.12, 2b ve 4/2): Bugün'ün en üstünde tek büyük düğme. Web `AttendanceCard`
 * ile aynı uç ve kural; çekimsizse kayıt gönderim kuyruğuna girer (sıra korunur), bağlantı gelince gider.
 * Son bilinen durum telefonda saklanır (çekimsiz açılışta da doğru düğme görünür). Günü bitirmek onay ister.
 */
export function AttendanceCard() {
  const { services, session, online } = useApp();
  const t = useTranslations('hr.attendance');
  const tm = useTranslations('mobile.field.mobileToday');
  const tc = useTranslations('mobile.common');
  const { locale } = useLocale();
  const reasonText = useRejectionText();
  const submit = useSubmit();
  const ob = useOutbox();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null);
  const allowed = session.status === 'signedIn' && session.me.permissions.includes('attendance.record') && !session.me.isOwner;
  const today = useQuery({
    queryKey: ['attendance-today'],
    enabled: allowed,
    networkMode: 'always',
    retry: false,
    queryFn: async (): Promise<Cached | null> => {
      if (online) {
        try {
          const r: Cached = { ...(await services.api.get<AttendanceToday>('/attendance/today')), fetchedAt: new Date().toISOString() };
          await services.db.setMeta(CACHE, JSON.stringify(r));
          return r;
        } catch {
          /* çekim zayıf: son bilinen durum */
        }
      }
      const raw = await services.db.getMeta(CACHE);
      try {
        return raw ? (JSON.parse(raw) as Cached) : null;
      } catch {
        return null;
      }
    },
  });
  // Kuyruktaki mesai kaydı sonradan gönderilince sunucu durumu yeniden alınır.
  const sentCount = (ob.data ?? []).filter((o) => o.action === 'ATTENDANCE' && o.status === 'SENT').length;
  const refetch = today.refetch;
  useEffect(() => {
    if (allowed && online && sentCount > 0) void refetch();
  }, [allowed, online, sentCount, refetch]);
  if (!allowed) return null;
  const v = attendanceView(today.data, ob.data, todayIso());

  const record = async () => {
    setBusy(true);
    setNote(null);
    try {
      const atMs = Date.now();
      const location = await services.location.forAction(atMs, 8_000);
      const kind = v.next;
      const item = await recordAttendance(services.outbox, { kind, at: new Date(atMs).toISOString(), location, label: tm('attendanceLabel', { kind: kind === 'CHECK_IN' ? t('start') : t('end') }) });
      const r = await submit(item, { title: tm('attendanceTitle'), alert: false });
      if (r.kind === 'SENT') {
        setNote({ text: `${kind === 'CHECK_IN' ? t('started') : t('ended')}${location ? '' : ` · ${t('noLocation')}`}`, tone: 'success' });
        void today.refetch();
      } else if (r.kind === 'UNPROCESSED' && r.item) setNote({ text: tm('attendanceRejected', { reason: reasonText(r.item) }), tone: 'danger' });
      else setNote({ text: tm('attendanceQueued'), tone: 'warning' });
    } finally {
      setBusy(false);
    }
  };
  const tap = () => {
    if (!v.checkedIn) return void record();
    // Günü bitirmek eldivenle yanlışlıkla basılabilir: kısa onay (web ile aynı metin).
    if (Platform.OS === 'web') return void record();
    Alert.alert(t('endConfirm'), t('endConfirmText'), [
      { text: tc('cancel'), style: 'cancel' },
      { text: t('end'), style: 'destructive', onPress: () => void record() },
    ]);
  };
  const status = v.checkedIn ? t('working') : v.dayDone ? t('dayDone') : t('notStarted');
  const detail = v.dayDone && v.firstIn && v.lastOut ? t('range', { start: hhmm(v.firstIn, locale), end: hhmm(v.lastOut, locale) }) : v.firstIn ? t('startedAt', { time: hhmm(v.firstIn, locale) }) : t('hint');

  return (
    <Card tone={v.checkedIn ? undefined : 'brand'} testID="attendance-card">
      <Row wrap style={{ justifyContent: 'space-between' }}>
        <P bold>{status}</P>
        {v.waiting > 0 && <Badge tone="warning" label={t('waiting', { count: v.waiting })} />}
      </Row>
      <P small muted>{detail}</P>
      {note && <P small bold tone={note.tone}>{note.text}</P>}
      <Button
        testID="attendance-toggle"
        variant={v.checkedIn ? 'secondary' : 'primary'}
        title={v.checkedIn ? t('end') : t('start')}
        loading={busy}
        onPress={tap}
      />
    </Card>
  );
}
