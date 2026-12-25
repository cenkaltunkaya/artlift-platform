import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { useTranslations } from 'use-intl';
import { formatPhone } from '@artlift/shared';
import { useApp } from '../../src/app-state';
import { confirmThen } from '../../src/field/fault-ui';
import { useErrorText, useLocale } from '../../src/i18n';
import { day } from '../../src/lib/time';
import type { PendingPortalUser } from '../../src/portal/types';
import { T } from '../../src/ui/theme';
import { Banner, Button, Card, Empty, Field, ListScreen, P, Row } from '../../src/ui/kit';

/**
 * mobil-18 — bina yöneticisi kendi binasındaki görevli ve sakin kayıtlarını uygulamadan onaylar / reddeder. Web portalıyla
 * aynı uçlar (`/portal/approvals`, yetki `portal.approve`; kapsam sunucuda). Çekim ister.
 */
export default function PortalApprovalsScreen() {
  const { services, online } = useApp();
  const t = useTranslations('portalUsers');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const { locale } = useLocale();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'approvals'], retry: false, queryFn: () => services.api.get<PendingPortalUser[]>('/portal/approvals') });
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);

  const decide = async (u: PendingPortalUser, approve: boolean) => {
    setBusy(u.id);
    setMessage(null);
    try {
      await services.api.post(`/portal/approvals/${u.id}/${approve ? 'approve' : 'reject'}`, approve ? {} : { reason: reason.trim() });
      setMessage({ tone: 'success', text: approve ? t('approved') : t('rejected') });
      setRejecting(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['portal-home'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      await q.refetch();
    } catch (e) {
      setMessage({ tone: 'danger', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <ListScreen
      testID="portal-approvals"
      data={q.data ?? []}
      keyExtractor={(u) => u.id}
      refreshing={q.isFetching}
      onRefresh={() => void q.refetch()}
      header={
        <>
          <Stack.Screen options={{ title: t('approvalsTitle') }} />
          <P small muted>{t('approvalsText')}</P>
          {message && <Banner tone={message.tone} text={message.text} testID="portal-approvals-message" />}
          {q.isError && <Banner tone="danger" text={errorText(q.error)} />}
          {!online && <P small muted>{tc('needsConnection')}</P>}
          {q.data?.length === 0 && <Empty text={t('emptyPENDING')} />}
        </>
      }
      renderItem={(u) => {
        const name = `${u.firstName} ${u.lastName}`;
        return (
          <Card testID="portal-approval">
            <P bold>{name}</P>
            {u.roleAssignments.map((a, i) => <P key={i} small muted>{`${a.role.name} · ${a.place}`}</P>)}
            <P small muted>{t('registered', { date: day(u.createdAt, locale) })}</P>
            <Button small variant="ghost" title={formatPhone(u.phone)} onPress={() => void Linking.openURL(`tel:${u.phone}`)} />
            {rejecting === u.id ? (
              <>
                <Field label={t('reason')} value={reason} maxLength={300} onChangeText={setReason} testID="portal-approval-reason" />
                <Row gap={T.space.sm}>
                  <Button flex small variant="secondary" title={t('cancel')} disabled={!!busy} onPress={() => setRejecting(null)} />
                  <Button flex small variant="danger" title={t('reject')} loading={busy === u.id} disabled={!online || !!busy} onPress={() => void decide(u, false)} testID="portal-approval-reject-confirm" />
                </Row>
              </>
            ) : (
              <Row gap={T.space.sm}>
                <Button flex small variant="secondary" title={t('reject')} disabled={!online || !!busy} onPress={() => { setReason(''); setRejecting(u.id); }} testID="portal-approval-reject" />
                <Button
                  flex
                  small
                  title={t('approve')}
                  loading={busy === u.id}
                  disabled={!online || !!busy}
                  testID="portal-approval-approve"
                  onPress={() => confirmThen(t('approve'), `${name} · ${u.roleAssignments.map((a) => `${a.role.name}, ${a.place}`).join(' · ')}`, t('approve'), t('cancel'), () => void decide(u, true))}
                />
              </Row>
            )}
          </Card>
        );
      }}
    />
  );
}
