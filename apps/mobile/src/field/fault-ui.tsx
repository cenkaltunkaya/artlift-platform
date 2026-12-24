import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, View } from 'react-native';
import { Text } from '../ui/text';
import { useTranslations } from 'use-intl';
import { useLocale } from '../i18n';
import { dateTime } from '../lib/time';
import type { OutboxItem } from '../offline/types';
import { T, useColors } from '../ui/theme';
import { Badge, Banner, Button, Card, P, Row } from '../ui/kit';
import type { FaultContact } from './fault-site';
import type { SyncPartRequest } from './types';

/**
 * Telefon arıza ekranının parçaları (tur 6, web `field/faults/[id]` ve `part-requests/field.tsx` ile aynı davranış).
 * Dokunma alanları en az 44 px; yön bağımsız stil.
 */

const TONE: Record<SyncPartRequest['status'], 'warning' | 'success' | 'danger' | 'muted'> = {
  AWAITING_PRICE: 'warning',
  QUOTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'muted',
  CANCELLED: 'muted',
  INSTALLED: 'success',
};

/** Bildiren / bina yöneticisi: ad + okunaklı telefon + "Ara" (web: "Bildirim: … ad + telefon"). */
export function ContactRows({ contacts }: { contacts: FaultContact[] }) {
  const t = useTranslations('mobile');
  if (!contacts.length) return null;
  return (
    <View style={{ gap: T.space.sm }}>
      {contacts.map((c) => (
        <Row key={c.role} wrap style={{ justifyContent: 'space-between' }}>
          <View style={{ flexShrink: 1, flexGrow: 1 }}>
            <P small muted>
              {t(c.role === 'REPORTER' ? 'field.mobileFault.reporter' : 'field.mobileFault.manager')}
            </P>
            <P small bold>
              {[c.name, c.phoneText].filter(Boolean).join(' · ')}
            </P>
          </View>
          {c.phone ? <Button variant="secondary" title={t('common.call')} onPress={() => void Linking.openURL(`tel:${c.phone}`)} testID={`call-${c.role.toLowerCase()}`} /> : null}
        </Row>
      ))}
    </View>
  );
}

/** Kapanır bölüm başlığı (tam genişlik, 48 px). */
export function Collapsible({ title, open, onToggle, children, testID }: { title: string; open: boolean; onToggle: () => void; children: ReactNode; testID?: string }) {
  const c = useColors();
  const t = useTranslations('mobile.field.mobileFault');
  return (
    <View style={{ gap: T.space.sm }}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ minHeight: T.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: T.space.sm, borderWidth: 1, borderColor: c.line, borderRadius: T.radius.md, backgroundColor: c.surface, paddingHorizontal: T.space.md }}
      >
        <Text style={{ color: c.ink, fontSize: T.font.md, fontWeight: '700', flexShrink: 1 }}>{title}</Text>
        <Text style={{ color: c.brandText, fontSize: T.font.sm, fontWeight: '700' }}>{open ? t('hide') : t('show')}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/**
 * Sunucudaki ve telefonda bekleyen parça talepleri: durum, kalemler, durum açıklaması; fiyatlanmamış kendi talebinde
 * "Geri çek". Fiyat ve talep notu pakette yoktur.
 */
export function PartRequestList({
  requests,
  queued,
  withdrawn,
  canWithdraw,
  onWithdraw,
}: {
  requests: SyncPartRequest[];
  queued: OutboxItem[];
  withdrawn: Set<string>;
  canWithdraw: boolean;
  onWithdraw: (r: SyncPartRequest) => void;
}) {
  const tp = useTranslations('partRequests');
  const to = useTranslations('mobile.field.outbox');
  const tm = useTranslations('mobile.field.mobileFault');
  const { locale } = useLocale();
  const lines = (l: { name: string; quantity: number }[]) => l.map((x) => `${x.name} × ${x.quantity.toLocaleString(locale)}`).join(', ');
  return (
    <View style={{ gap: T.space.sm }}>
      {queued.map((o) => {
        const body = o.body as { lines?: { name: string; quantity: number }[] };
        return (
          <Card key={o.clientId} tone="warning">
            <Row wrap>
              <Badge tone="warning" label={tp('field.queued')} />
              <Badge tone={o.status === 'SENT' ? 'success' : 'muted'} label={to(`status.${o.status}`)} />
            </Row>
            <P small>{lines(body.lines ?? [])}</P>
          </Card>
        );
      })}
      {requests.map((r) => {
        const gone = withdrawn.has(r.id);
        return (
          <Card key={r.id} testID="part-request">
            <Row wrap>
              <Badge tone={TONE[r.status]} label={tp(`status.${r.status}`)} />
              <P small muted>
                {dateTime(r.requestedAt, locale)}
              </P>
            </Row>
            <P small>{lines(r.lines)}</P>
            {r.status === 'APPROVED' ? (
              <Banner tone="success" text={tp('field.statusHint.APPROVED')} />
            ) : r.status === 'REJECTED' ? (
              <Banner tone="danger" text={tp('field.statusHint.REJECTED')} />
            ) : (
              <P small muted>
                {tp(`field.statusHint.${r.status}`)}
              </P>
            )}
            {gone ? <Badge label={tm('withdrawQueued')} /> : r.status === 'AWAITING_PRICE' && r.requestedByMe && canWithdraw ? <Button variant="secondary" title={tp('field.withdraw')} onPress={() => onWithdraw(r)} testID="withdraw-part-request" /> : null}
          </Card>
        );
      })}
    </View>
  );
}

/** Onay sorusu (telefonda Alert; web önizlemesinde Alert yok, doğrudan çalışır). */
export function confirmThen(title: string, text: string, okLabel: string, cancelLabel: string, run: () => void) {
  if (Platform.OS === 'web') return run();
  Alert.alert(title, text, [
    { text: cancelLabel, style: 'cancel' },
    { text: okLabel, onPress: run },
  ]);
}

/** Hata 1: başka arızada sahadayken önceden uyarı (+ "Sonra döneceğim, buna geç" ya da "o arızaya git"). */
export function SiteConflictCard({ number, canLeave, otherId, onSwitch, busy }: { number: string; canLeave: boolean; otherId: string; onSwitch: () => void; busy: boolean }) {
  const t = useTranslations('mobile.field.mobileFault');
  return (
    <Card tone="warning" testID="site-conflict">
      <P bold tone="warning">
        {t('onSiteElsewhere', { number })}
      </P>
      <P small>{canLeave ? t('switchHint', { number }) : t('mustCloseOther', { number })}</P>
      {canLeave ? <Button title={t('switchHere', { number })} loading={busy} onPress={onSwitch} testID="switch-fault" /> : null}
      <Button variant="secondary" title={t('gotoOther', { number })} onPress={() => router.push(`/field/faults/${otherId}`)} testID="goto-other-fault" />
    </Card>
  );
}
