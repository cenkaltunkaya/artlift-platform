import type { FieldLocation } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { ApiError } from '../../src/api/client';
import { useApp } from '../../src/app-state';
import { FirstLocationModal, type FirstLocationFix } from '../../src/components/first-location';
import { saveBuildingLocation } from '../../src/field/actions';
import { usePackage } from '../../src/field/data';
import { remoteOptions, type RemoteOption, type ScanContext } from '../../src/field/scan-lookup';
import { useErrorText } from '../../src/i18n';
import { Badge, Banner, Button, Card, Empty, P, Row, Screen } from '../../src/ui/kit';

/**
 * mobil-13 — telefondaki listede olmayan asansör (QR ile gelindi, çekim var): web saha ekranıyla aynı uçtan sorulur ve
 * aynı işler sunulur: bana atanmış arıza, havuzdaki arızayı üstlen, bakımı başlat / devam et. İşlem sunucuda yapılır
 * (kural ve yetki orada), ardından işler yenilenir ve uygulamanın normal ekranı açılır.
 */
export default function RemoteElevator() {
  const { code, method } = useLocalSearchParams<{ code: string; method?: string }>();
  const { services, session, online, syncNow } = useApp();
  const t = useTranslations('mobile.field.remote');
  const tf = useTranslations('mobile.field');
  const tc = useTranslations('mobile.common');
  const errorText = useErrorText();
  const errors = useTranslations('errors');
  const p = usePackage();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState<Extract<RemoteOption, { kind: 'MAINTENANCE_START' }> | null>(null);
  const perms = session.status === 'signedIn' ? session.me.permissions : [];
  const via = { method: method === 'QR' ? 'QR' : 'MANUAL', code: code ?? '' } as const;
  const q = useQuery({
    queryKey: ['scan-context', code],
    enabled: online && !!code,
    retry: false,
    staleTime: 0,
    queryFn: () => services.api.get<ScanContext>(`/maintenance/scan/${encodeURIComponent(code ?? '')}`),
  });
  const ctx = q.data;
  const rules = p.data?.pkg?.templates.maintenanceRules;

  const startMaintenance = async (o: Extract<RemoteOption, { kind: 'MAINTENANCE_START' }>, fix: FieldLocation | null, at: string) => {
    const location = fix ?? (await services.location.forAction(new Date(at).getTime()));
    const r = await services.api.post<{ id: string }>('/maintenance/start', { code: via.code, method: via.method, qrSkipReason: '', location, at, ...(o.confirmOpenFault ? { confirmOpenFault: true } : {}) });
    await syncNow();
    router.replace({ pathname: '/field/[id]', params: { id: r.id ?? o.maintenanceId } });
  };

  const run = async (o: RemoteOption) => {
    setError(null);
    setBusy(`${o.kind}:${'faultId' in o ? o.faultId : o.maintenanceId}`);
    try {
      if (o.kind === 'FAULT_CLAIM') await services.api.post(`/faults/${o.faultId}/claim`);
      if (o.kind === 'FAULT_CLAIM' || o.kind === 'FAULT_OPEN') {
        await syncNow();
        return router.replace({ pathname: '/field/faults/[id]', params: { id: o.faultId, ...via } });
      }
      if (o.kind === 'MAINTENANCE_RESUME') {
        await syncNow();
        return router.replace({ pathname: '/field/[id]', params: { id: o.maintenanceId } });
      }
      // Binanın konumu kayıtlı değilse ve firma konum istiyorsa önce "ilk konum kaydı" (uygulamanın olağan akışı).
      if (ctx && !ctx.elevator.building.hasLocation && (rules?.locationRequired ?? true)) return setLocating(o);
      await startMaintenance(o, null, new Date().toISOString());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const saveLocation = async (fix: FirstLocationFix) => {
    const o = locating;
    if (!o || !ctx) return;
    const at = new Date().toISOString();
    setLocating(null);
    setBusy(`${o.kind}:${o.maintenanceId}`);
    try {
      await saveBuildingLocation(services.outbox, { buildingId: ctx.elevator.building.id, label: `${ctx.elevator.building.name} · ${t('startMaintenance')}`, location: fix, at, ref: { type: 'maintenance', id: o.maintenanceId } });
      await services.outbox.flush({ force: true });
      await startMaintenance(o, fix, at);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const options = ctx ? remoteOptions(ctx, (x) => perms.includes(x)) : [];
  const title = (o: RemoteOption) =>
    o.kind === 'FAULT_CLAIM' ? t('claim', { number: o.number }) : o.kind === 'FAULT_OPEN' ? t('openFault', { number: o.number }) : o.kind === 'MAINTENANCE_RESUME' ? t('resumeMaintenance') : t('startMaintenance');
  const notFound = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403);

  return (
    <Screen testID="remote-elevator" refreshing={q.isFetching && !q.isLoading} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: ctx?.elevator.code ?? t('title') }} />
      {ctx && <FirstLocationModal visible={!!locating} buildingName={ctx.elevator.building.name} onSave={saveLocation} onCancel={() => setLocating(null)} />}
      {!online && <Empty text={tc('notInPackage')} />}
      {online && q.isLoading && <P small muted>{t('checking')}</P>}
      {q.isError && <Banner tone="danger" text={notFound ? t('notFound') : errorText(q.error)} testID="remote-error" />}
      {ctx && (
        <>
          <Card>
            <P bold>{`${ctx.elevator.code} · ${ctx.elevator.building.name} – ${ctx.elevator.name}`}</P>
            <P small muted>{t('notMine')}</P>
          </Card>
          {error && <Banner tone="danger" text={error} testID="remote-action-error" />}
          {ctx.maintenanceBlocked && <Banner tone="danger" text={errors('elevator_red_label')} testID="red-label-block" />}
          {options.map((o) => {
            const key = `${o.kind}:${'faultId' in o ? o.faultId : o.maintenanceId}`;
            const trapped = 'trapped' in o && o.trapped;
            return (
              <Row key={key} gap={8}>
                <Button flex testID={`remote-${o.kind}`} variant={trapped ? 'danger' : o.kind === 'MAINTENANCE_START' && options.length > 1 ? 'secondary' : 'primary'} title={title(o)} loading={busy === key} disabled={!!busy && busy !== key} onPress={() => void run(o)} />
                {trapped ? <Badge tone="danger" label={tf('trapped')} /> : null}
              </Row>
            );
          })}
          {options.length === 0 && !ctx.maintenanceBlocked && <Empty text={t('nothing')} />}
        </>
      )}
    </Screen>
  );
}
