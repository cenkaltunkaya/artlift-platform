import { useState } from 'react';
import { Image, View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useOutbox } from '../../../src/field/data';
import { supersededByLater, waitingReason } from '../../../src/field/feedback';
import { useLocale, useRejectionText, useRuleHint } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import { confirmThen } from '../../../src/field/fault-ui';
import { canDismiss, canHandOver, canResend, type ResendResult } from '../../../src/offline/outbox';
import { payloadTexts } from '../../../src/offline/payload-preview';
import type { OutboxStatus } from '../../../src/offline/types';
import { T } from '../../../src/ui/theme';
import { Badge, Button, Card, Empty, P, Row, Screen } from '../../../src/ui/kit';

const TONE: Record<OutboxStatus, 'muted' | 'brand' | 'success' | 'danger'> = { PENDING: 'muted', SENDING: 'brand', SENT: 'success', UNPROCESSED: 'danger' };

/**
 * Bekleyen işlemler (24.12.2026; eski adı "Bekleyen gönderimler"): bekliyor / gönderiliyor / gönderildi / işlenemedi (B.3).
 * Çekim gelince kendiliğinden gider; her kayıtta "Yeniden gönder" (B.4).
 */
export default function OutboxScreen() {
  const { services, flushNow, resendOne, online } = useApp();
  const t = useTranslations('mobile.field.outbox');
  const tc = useTranslations('mobile.common');
  const { locale } = useLocale();
  const reasonText = useRejectionText();
  const hint = useRuleHint();
  const ob = useOutbox();
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ResendResult>>({});
  const all = ob.data ?? [];
  const resend = async (clientId: string) => {
    setResending(clientId);
    const r = await resendOne(clientId);
    if (r) setResults((x) => ({ ...x, [clientId]: r }));
    setResending(null);
  };
  const items = [...(ob.data ?? [])].reverse();
  const waiting = items.some((o) => o.status === 'PENDING' || (o.status === 'UNPROCESSED' && !o.reported && !o.ruleRejected && !o.reportFailed));
  return (
    <Screen refreshing={busy} onRefresh={() => void flushNow()} testID="outbox-screen">
      <StatusBanners showPush={false} />
      <P small muted>{t('intro')}</P>
      {waiting && (
        <Button
          title={t('sendNow')}
          loading={busy}
          disabled={!online || !!resending}
          disabledReason={online ? undefined : tc('needsConnection')}
          testID="outbox-send-all"
          onPress={async () => {
            setBusy(true);
            await flushNow();
            setBusy(false);
          }}
        />
      )}
      {items.length === 0 && <Empty text={t('empty')} />}
      <View style={{ gap: T.space.sm }}>
        {items.map((o) => {
          const res = results[o.clientId];
          // Sonuç yalnız kayıt hâlâ o durumdaysa gösterilir (sonradan kendiliğinden gittiyse eski uyarı kalmaz).
          const noteKind = res && o.status === 'PENDING' && (res.kind === 'WAITING' || res.kind === 'BLOCKED' || res.kind === 'TOO_SOON') ? res.kind : null;
          const wait = waitingReason(o, online);
          // mobil-10: ofise iletilemeyeceği kesinleşen kayıt: içerik gösterilir, onayla kaldırılabilir.
          const failed = o.status === 'UNPROCESSED' && !o.reported && !o.ruleRejected && !!o.reportFailed;
          return (
          <Card key={o.clientId} testID={`outbox-item-${o.status}`} tone={o.status === 'UNPROCESSED' ? (o.ruleRejected ? 'warning' : 'danger') : undefined}>
            <Row style={{ justifyContent: 'space-between' }}>
              <P bold>{o.label}</P>
              <Badge label={o.ruleRejected ? t('status.RULE') : failed ? t('status.FAILED') : t(`status.${o.status}`)} tone={o.ruleRejected ? 'warning' : TONE[o.status]} />
            </Row>
            <P small muted>
              {dateTime(o.createdAt, locale)}
              {o.attempts > 0 ? ` · ${t('attempts', { count: o.attempts })}` : ''}
              {o.files.length ? ` · 📷 ${o.files.length}` : ''}
            </P>
            {o.status === 'UNPROCESSED' ? (
              <>
                {/* Sunucunun ret sebebi anlaşılır metinle (ör. "QR gerekli", "binaya 7300 m uzaktasınız"). */}
                <P small bold tone="danger">{o.stuck ? t('stuckReason') : t('reason', { reason: reasonText(o) })}</P>
                {/* Ar-Ge tur 6 kalanları: kural reddi ofise gitmez; sebebe göre ne yapılacağı yazılır. */}
                {o.ruleRejected ? (
                  <>
                    <P small>{hint(o)}</P>
                    <P small muted>{t('ruleRejected')}</P>
                  </>
                ) : (
                  <P small>{o.reported ? t('unprocessedHint') : failed ? t('reportFailed') : t('notReported')}</P>
                )}
              </>
            ) : wait ? (
              // 24.12.2026: teknik kod ("NETWORK") yerine okunur sebep.
              <P small muted>{t(`waiting.${wait}`)}</P>
            ) : null}
            {failed && (
              <>
                {o.officeNotified ? <P small muted>{t('officeNotified')}</P> : null}
                {payloadTexts(o.body).map((x, i) => (
                  <P small key={i}>{t('failedNote', { text: x })}</P>
                ))}
                {o.files.length > 0 && (
                  <Row wrap gap={T.space.sm}>
                    {o.files.filter((f) => f.type.startsWith('image/')).map((f) => (
                      <Image key={f.uri} source={{ uri: f.uri }} style={{ width: 72, height: 72, borderRadius: T.radius.md }} />
                    ))}
                  </Row>
                )}
              </>
            )}
            {noteKind && (
              <P small tone="warning">
                {noteKind === 'BLOCKED' ? (res?.blockedBy ? t('resend.BLOCKED', { label: res.blockedBy.label }) : t('resend.WAITING')) : t(`resend.${noteKind}`)}
              </P>
            )}
            {res?.kind === 'SENT' && o.status === 'SENT' && <P small tone="success">{t('resend.SENT')}</P>}
            {/* 24.12.2026: her kayıtta "Yeniden gönder" (ofise iletilmiş kayıt hariç: onu ofis bağlar, çift kayıt olmasın). */}
            {canResend(o) && !(o.status === 'UNPROCESSED' && supersededByLater(all, o)) && (
              <Button
                small
                variant="secondary"
                title={t('resendOne')}
                testID="outbox-resend"
                loading={resending === o.clientId}
                disabled={!online || busy || (!!resending && resending !== o.clientId)}
                disabledReason={online ? undefined : tc('needsConnection')}
                onPress={() => void resend(o.clientId)}
              />
            )}
            {/* mobil-03: sunucu hatasında takılan kayıt arkadakileri bekletmesin: ofise devredilir, sıra devam eder. */}
            {canHandOver(o) && (
              <>
                <P small tone="warning">{t('handOverHint')}</P>
                <Button
                  small
                  variant="secondary"
                  title={t('handOver')}
                  testID="outbox-hand-over"
                  disabled={!online || busy || !!resending}
                  disabledReason={online ? undefined : tc('needsConnection')}
                  onPress={() =>
                    confirmThen(t('handOver'), t('handOverConfirm'), t('handOver'), tc('cancel'), () => {
                      void services.outbox.handOver(o.clientId).then(() => flushNow());
                    })
                  }
                />
              </>
            )}
            {canDismiss(o) && (
              <Button
                small
                variant="ghost"
                title={t('dismiss')}
                testID="outbox-dismiss"
                onPress={() =>
                  failed
                    ? confirmThen(t('dismissFailedTitle'), t('dismissFailedText', { count: o.files.length }), t('dismissFailed'), tc('cancel'), () => void services.outbox.dismiss(o.clientId))
                    : void services.outbox.dismiss(o.clientId)
                }
              />
            )}
          </Card>
          );
        })}
      </View>
    </Screen>
  );
}
