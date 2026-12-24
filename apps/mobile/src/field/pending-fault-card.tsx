import { router } from 'expo-router';
import { Linking } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { useLocale } from '../i18n';
import { dateTime } from '../lib/time';
import { Badge, Button, Card, P, Row } from '../ui/kit';
import { elevatorTitle, type PackageView } from './data';
import { officePhoneOf, type LocalNewFault } from './new-fault';
import { formatPhone, telUrl } from './today';

/**
 * 24.12.2026 — telefonda açılıp henüz sunucudan numarasıyla gelmemiş arızanın geçici satırı (docs/01 B.4).
 * Bekleyen mahsur/acil kayıtta "ofise HENÜZ ULAŞMADI" uyarısı ve "Ofisi ara" düğmesi vardır. Dokununca "Bekleyen işlemler".
 */
export function PendingFaultCard({ row, view }: { row: LocalNewFault; view: PackageView }) {
  const { session, online } = useApp();
  const t = useTranslations('mobile');
  const tf = useTranslations('mobile.field.mobileToday.fault');
  const { locale } = useLocale();
  const e = view.elevator(row.elevatorId);
  const b = e ? view.building(e.buildingId) : undefined;
  const phone = session.status === 'signedIn' ? officePhoneOf(session.me.tenant) : null;
  const critical = row.trapped || row.urgent;
  const waiting = row.state === 'WAITING';
  return (
    <Card tone={row.state === 'REJECTED' || critical ? 'danger' : row.state === 'SENT' ? 'brand' : 'warning'} onPress={() => router.push('/field/outbox')} testID={`pending-fault-${row.state}`}>
      <Row wrap>
        <P bold>{row.state === 'SENT' && row.number ? row.number : tf('newRow')}</P>
        {row.trapped && <Badge tone="danger" label={t('field.trapped')} />}
        <Badge tone={row.state === 'REJECTED' ? 'danger' : row.state === 'SENT' ? 'success' : 'warning'} label={row.state === 'REJECTED' ? t('field.outbox.status.UNPROCESSED') : row.state === 'SENT' ? t('field.outbox.status.SENT') : t('common.pendingBadge')} />
      </Row>
      <P small bold>{row.state === 'REJECTED' ? tf('rejectedRow') : row.state === 'SENT' ? tf('sentRow') : tf('queuedText')}</P>
      {e ? <P small>{elevatorTitle(e, b)}</P> : null}
      {row.description ? <P small muted numberOfLines={2}>{row.description}</P> : null}
      <P small muted>{dateTime(row.createdAt, locale)}</P>
      {waiting && <P small muted>{tf('queuedNext')}</P>}
      {waiting && critical && (
        <>
          <P small bold tone="danger">{online ? tf('notSentYetTrapped') : tf('offlineTrapped')}</P>
          {phone ? (
            <Button small variant="danger" title={tf('callOffice', { phone: formatPhone(phone) })} onPress={() => void Linking.openURL(telUrl(phone))} testID="pending-fault-call-office" />
          ) : (
            <P small bold tone="danger">{tf('callOfficeNoPhone')}</P>
          )}
        </>
      )}
    </Card>
  );
}
