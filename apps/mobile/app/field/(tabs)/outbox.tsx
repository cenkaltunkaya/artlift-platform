import { useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useOutbox } from '../../../src/field/data';
import { useLocale, useRejectionText, useRuleHint } from '../../../src/i18n';
import { dateTime } from '../../../src/lib/time';
import type { OutboxStatus } from '../../../src/offline/types';
import { T } from '../../../src/ui/theme';
import { Badge, Button, Card, Empty, H2, P, Row, Screen } from '../../../src/ui/kit';

const TONE: Record<OutboxStatus, 'muted' | 'brand' | 'success' | 'danger'> = { PENDING: 'muted', SENDING: 'brand', SENT: 'success', UNPROCESSED: 'danger' };

/** Bekleyen gönderimler: bekliyor / gönderiliyor / gönderildi / işlenemedi (B.3). */
export default function OutboxScreen() {
  const { services, flushNow, online } = useApp();
  const t = useTranslations('mobile.field.outbox');
  const tc = useTranslations('mobile.common');
  const { locale } = useLocale();
  const reasonText = useRejectionText();
  const hint = useRuleHint();
  const ob = useOutbox();
  const [busy, setBusy] = useState(false);
  const items = [...(ob.data ?? [])].reverse();
  const waiting = items.some((o) => o.status === 'PENDING' || (o.status === 'UNPROCESSED' && !o.reported && !o.ruleRejected));
  return (
    <Screen refreshing={busy} onRefresh={() => void flushNow()} testID="outbox-screen">
      <StatusBanners showPush={false} />
      <H2>{t('title')}</H2>
      {waiting && (
        <Button
          title={t('sendNow')}
          loading={busy}
          disabled={!online}
          disabledReason={tc('needsConnection')}
          onPress={async () => {
            setBusy(true);
            await flushNow();
            setBusy(false);
          }}
        />
      )}
      {items.length === 0 && <Empty text={t('empty')} />}
      <View style={{ gap: T.space.sm }}>
        {items.map((o) => (
          <Card key={o.clientId} tone={o.status === 'UNPROCESSED' ? (o.ruleRejected ? 'warning' : 'danger') : undefined}>
            <Row style={{ justifyContent: 'space-between' }}>
              <P bold>{o.label}</P>
              <Badge label={o.ruleRejected ? t('status.RULE') : t(`status.${o.status}`)} tone={o.ruleRejected ? 'warning' : TONE[o.status]} />
            </Row>
            <P small muted>
              {dateTime(o.createdAt, locale)}
              {o.attempts > 0 ? ` · ${t('attempts', { count: o.attempts })}` : ''}
              {o.files.length ? ` · 📷 ${o.files.length}` : ''}
            </P>
            {o.status === 'UNPROCESSED' ? (
              <>
                {/* Sunucunun ret sebebi anlaşılır metinle (ör. "QR gerekli", "binaya 7300 m uzaktasınız"). */}
                <P small bold tone="danger">{t('reason', { reason: reasonText(o) })}</P>
                {/* Ar-Ge tur 6 kalanları: kural reddi ofise gitmez; sebebe göre ne yapılacağı yazılır. */}
                {o.ruleRejected ? (
                  <>
                    <P small>{hint(o)}</P>
                    <P small muted>{t('ruleRejected')}</P>
                  </>
                ) : (
                  <P small>{o.reported ? t('unprocessedHint') : t('notReported')}</P>
                )}
              </>
            ) : o.lastErrorCode && o.status !== 'SENT' ? (
              <P small muted>{t('lastError', { code: o.lastErrorCode })}</P>
            ) : null}
            {(o.status === 'SENT' || (o.status === 'UNPROCESSED' && (o.reported || o.ruleRejected))) && (
              <Button small variant="ghost" title={t('dismiss')} onPress={() => void services.outbox.dismiss(o.clientId)} />
            )}
          </Card>
        ))}
      </View>
    </Screen>
  );
}
