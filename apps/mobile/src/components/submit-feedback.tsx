import { router } from 'expo-router';
import { useCallback } from 'react';
import { Alert } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { awaitSubmit, latestRejection, type SubmitResult } from '../field/feedback';
import { useOutbox } from '../field/data';
import { useRejectionText, useRuleHint } from '../i18n';
import type { OutboxItem } from '../offline/types';
import { Banner } from '../ui/kit';

/**
 * Saha kaydını gönderip sonucunu teknisyene söyler: gönderildi / telefonda bekliyor / işlenemedi (sebep + "ofise iletildi").
 * `alert: false` verilirse yalnız sonuç döner (ekran kendi bandını gösterir).
 */
export function useSubmit() {
  const { services, flushNow } = useApp();
  const t = useTranslations('mobile.field.submit');
  const reasonText = useRejectionText();
  const hint = useRuleHint();
  return useCallback(
    async (item: OutboxItem, opts: { title: string; sentText?: string; alert?: boolean }): Promise<SubmitResult> => {
      const r = await awaitSubmit(services.outbox, item.clientId, flushNow);
      if (opts.alert === false) return r;
      if (r.kind === 'UNPROCESSED' && r.item) {
        // Ar-Ge tur 6 kalanları: kural reddinde ofise bir şey gitmez; teknisyen ne yapacağını görür.
        const tail = r.item.ruleRejected ? `${hint(r.item)}\n\n${t('ruleRejected')}` : r.item.reported ? t('forwarded') : t('notForwarded');
        Alert.alert(t('rejectedTitle'), `${t('rejected', { label: item.label, reason: reasonText(r.item) })}\n\n${tail}`);
      } else if (r.kind === 'SENT') Alert.alert(opts.title, opts.sentText ?? t('sent', { label: item.label }));
      else Alert.alert(opts.title, t('queued', { label: item.label }));
      return r;
    },
    [services.outbox, flushNow, t, reasonText, hint],
  );
}

/** Bu kayda ait geçerli son ret: kırmızı bant (dokununca Gönderimler). */
export function RejectionBanner({ refId, actions, testID }: { refId: string; actions?: OutboxItem['action'][]; testID?: string }) {
  const ob = useOutbox();
  const t = useTranslations('mobile.field.submit');
  const reasonText = useRejectionText();
  const hint = useRuleHint();
  const r = latestRejection(ob.data, refId, actions);
  if (!r) return null;
  return (
    <Banner
      tone="danger"
      testID={testID ?? 'rejection-banner'}
      text={`${t('rejectedShort', { label: r.label, reason: reasonText(r) })} ${r.ruleRejected ? hint(r) : r.reported ? t('forwarded') : t('notForwarded')}`}
      onPress={() => router.push('/field/outbox')}
    />
  );
}
