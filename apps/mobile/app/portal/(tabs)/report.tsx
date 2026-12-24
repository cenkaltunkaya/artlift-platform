import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { useErrorText } from '../../../src/i18n';
import type { PortalHome } from '../../../src/portal/types';
import { Banner, Button, Card, Check, Field, H2, P, Screen, Segmented } from '../../../src/ui/kit';

/** Arıza bildir ("içeride mahsur var" dahil). Çekim ister (kuyruğa girmez; mimari M.3). */
export default function PortalReport() {
  const { services, online } = useApp();
  const t = useTranslations('mobile.portal');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const home = useQuery({ queryKey: ['portal-home'], queryFn: () => services.api.get<PortalHome>('/portal/home') });
  const elevators = (home.data?.buildings ?? []).flatMap((b) => b.elevators.map((e) => ({ id: e.id, label: b.elevators.length > 1 || (home.data?.buildings.length ?? 0) > 1 ? `${b.name} · ${e.name}` : e.name })));
  const [elevatorId, setElevatorId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [trapped, setTrapped] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const chosen = elevatorId ?? (elevators.length === 1 ? elevators[0]!.id : null);
  const submit = useMutation({
    mutationFn: () => services.api.post<{ number: string; existing?: boolean }>('/portal/faults', { elevatorId: chosen, description: description.trim(), trapped }),
    onSuccess: (r) => {
      setDone(t(r.existing ? 'reportedExisting' : 'reported', { number: r.number }));
      setDescription('');
      setTrapped(false);
    },
  });
  return (
    <Screen testID="portal-report">
      <StatusBanners showPush={false} />
      {done && <Banner tone="success" text={done} />}
      <Card>
        <H2>{t('reportElevator')}</H2>
        <Segmented value={chosen} options={elevators.map((e) => ({ value: e.id, label: e.label }))} onChange={setElevatorId} />
        <Field label={t('description')} placeholder={t('descriptionHint')} multiline value={description} onChangeText={setDescription} />
        <Check label={t('trapped')} value={trapped} onChange={setTrapped} />
        {trapped && <P small tone="danger">{t('trappedHint')}</P>}
        {submit.isError && <Banner tone="danger" text={errorText(submit.error)} />}
        <Button
          variant={trapped ? 'danger' : 'primary'}
          title={t('submit')}
          disabled={!online || !chosen || description.trim().length < 3}
          disabledReason={!online ? tc('needsConnection') : null}
          loading={submit.isPending}
          onPress={() => submit.mutate()}
        />
      </Card>
    </Screen>
  );
}
