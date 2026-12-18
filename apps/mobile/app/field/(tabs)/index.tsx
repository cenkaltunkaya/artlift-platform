import { distanceM } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { addressOf, elevatorTitle, pendingFor, useOutbox, usePackage } from '../../../src/field/data';
import { withLocalProgress } from '../../../src/field/local-state';
import { useLocale } from '../../../src/i18n';
import { day, hhmm } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, H2, P, Row, Screen, Segmented } from '../../../src/ui/kit';

/** Teknisyen "Bugün": telefondaki paketten (çekimsiz de açılır). */
export default function Today() {
  const { syncNow, syncing, services, online } = useApp();
  const t = useTranslations('mobile');
  const tm = useTranslations('maintenance.status');
  const tf = useTranslations('faults.status');
  const { locale } = useLocale();
  const p = usePackage();
  const ob = useOutbox();
  const [sort, setSort] = useState<'default' | 'nearest'>('default');
  const [here, setHere] = useState(services.location.lastKnown?.coords ?? null);
  const view = p.data;
  const pkg = view?.pkg ?? null;
  const pending = (ob.data ?? []).filter((o) => o.status === 'PENDING' || o.status === 'SENDING').length;
  const unprocessed = (ob.data ?? []).filter((o) => o.status === 'UNPROCESSED').length;
  // Telefondaki paket + teknisyenin kendi gönderdiği/kuyruktaki işlemler: iş bitince liste hemen güncellenir.
  const local = useMemo(() => (pkg ? withLocalProgress(pkg, ob.data) : null), [pkg, ob.data]);
  // Havuzdaki mahsur arıza uyarısı (çekim varsa; havuz ekranıyla aynı uç ve önbellek).
  const pool = useQuery({
    queryKey: ['faults-mine'],
    queryFn: () => services.api.get<{ pool: { id: string; trapped: boolean }[] }>('/faults/mine'),
    enabled: online && !!pkg,
  });
  const poolTrapped = (pool.data?.pool ?? []).some((f) => f.trapped);
  const refresh = () => {
    void syncNow();
    if (online) void pool.refetch();
  };

  const maint = useMemo(() => {
    if (!local || !view) return [];
    const rows = local.maintenances.map((m) => {
      const e = view.elevator(m.elevatorId);
      const b = e ? view.building(e.buildingId) : undefined;
      const dist = here && b?.latitude != null && b.longitude != null ? distanceM(here, { latitude: b.latitude, longitude: b.longitude }) : null;
      return { m, e, b, dist };
    });
    const rank = { IN_PROGRESS: 0, PLANNED: 1, COMPLETED: 2 } as const;
    return rows.sort((a, b) =>
      sort === 'nearest' && a.dist != null && b.dist != null && a.m.status === b.m.status
        ? a.dist - b.dist
        : rank[a.m.status] - rank[b.m.status] || (a.b?.region ?? '').localeCompare(b.b?.region ?? '') || (a.e?.code ?? '').localeCompare(b.e?.code ?? ''),
    );
  }, [local, view, sort, here]);

  const done = local?.maintenances.filter((m) => m.status === 'COMPLETED').length ?? 0;

  return (
    <Screen refreshing={syncing} onRefresh={refresh} testID="field-today">
      <StatusBanners />
      <Row style={{ justifyContent: 'space-between' }}>
        <P small muted>{view?.lastSync ? t('common.lastSync', { time: hhmm(view.lastSync, locale) }) : t('common.neverSynced')}</P>
        <Button small variant="ghost" title={t('common.refresh')} onPress={refresh} loading={syncing} />
      </Row>
      {pending > 0 && <Banner tone="brand" text={t('field.pendingCount', { count: pending })} onPress={() => router.push('/field/outbox')} />}
      {unprocessed > 0 && <Banner tone="danger" text={t('field.unprocessedCount', { count: unprocessed })} onPress={() => router.push('/field/outbox')} />}
      {poolTrapped && <Banner tone="danger" text={t('field.poolTrapped')} onPress={() => router.push('/field/faults')} testID="pool-trapped" />}
      {!pkg && !p.isLoading && <Card tone="warning"><P>{t('field.noPackage')}</P></Card>}

      {pkg && local && (
        <>
          <H2>{t('field.myFaults')}</H2>
          {local.faults.length === 0 && <Empty text={t('field.empty')} />}
          {local.faults.map((f) => {
            const e = view!.elevator(f.elevatorId);
            const b = e ? view!.building(e.buildingId) : undefined;
            return (
              <Card key={f.id} tone={f.trapped ? 'danger' : 'brand'} onPress={() => router.push(`/field/faults/${f.id}`)} testID={`fault-${f.number}`}>
                <Row wrap>
                  <P bold>{f.number}</P>
                  {f.trapped && <Badge tone="danger" label={t('field.trapped')} />}
                  {f.closing ? (
                    <Badge tone="success" label={t('field.fault.closing')} />
                  ) : (
                    <Badge tone="brand" label={f.status === 'IN_PROGRESS' ? tf('IN_PROGRESS') : f.departedAt && f.status === 'ASSIGNED' ? t('field.fault.onTheWay') : tf(f.status)} />
                  )}
                  {f.awaitingParts && !f.closing && <Badge tone="warning" label={t('field.awaitingParts')} />}
                  {pendingFor(ob.data, f.id).length > 0 && <Badge tone="brand" label={t('common.pendingBadge')} />}
                </Row>
                <P small>{elevatorTitle(e, b)}</P>
                {f.description ? <P small muted numberOfLines={2}>{f.description}</P> : null}
              </Card>
            );
          })}
          <Button
            variant={poolTrapped ? 'danger' : 'secondary'}
            title={pool.data ? t('field.poolCount', { count: pool.data.pool.length }) : t('field.pool')}
            onPress={() => router.push('/field/faults')}
          />

          {pkg.workOrders.length > 0 && <H2>{t('field.workOrders')}</H2>}
          {pkg.workOrders.map((w) => (
            <Card key={w.id} onPress={() => router.push(`/field/work-orders/${w.id}`)}>
              <Row wrap>
                <P bold>{w.number}</P>
                <Badge label={`${w.steps.filter((s) => s.status !== 'TODO').length}/${w.steps.length}`} tone="brand" />
              </Row>
              <P small>{w.title}</P>
              <P small muted>{view!.building(w.buildingId)?.name ?? ''}</P>
            </Card>
          ))}

          {pkg.inspectionAppointments.length > 0 && <H2>{t('field.appointments')}</H2>}
          {pkg.inspectionAppointments.map((a) => {
            const e = view!.elevator(a.elevatorId);
            return (
              <Card key={a.id} onPress={() => router.push({ pathname: '/field/inspections/new', params: { elevatorId: a.elevatorId } })}>
                <P bold>
                  {day(a.plannedOn, locale)} {a.timeWindow}
                </P>
                <P small>{elevatorTitle(e, e ? view!.building(e.buildingId) : undefined)}</P>
                <P small muted>{a.bodyName}</P>
              </Card>
            );
          })}

          <H2 right={<P small muted>{t('field.maintenanceProgress', { done, total: pkg.maintenances.length })}</P>}>{t('field.maintenances')}</H2>
          <Segmented
            value={sort}
            options={[
              { value: 'default', label: t('field.sortDefault') },
              { value: 'nearest', label: t('field.sortNearest') },
            ]}
            onChange={(v) => {
              setSort(v);
              if (v === 'nearest' && !here) void services.location.forAction().then((l) => l && setHere(l));
            }}
          />
          <View style={{ gap: T.space.sm }}>
            {maint.map(({ m, e, b, dist }) => (
              <Card key={m.id} onPress={() => router.push(`/field/${m.id}`)} tone={m.status === 'IN_PROGRESS' ? 'brand' : undefined} testID={`maintenance-${e?.code ?? m.id}`}>
                <Row wrap>
                  <P bold>{elevatorTitle(e, b)}</P>
                </Row>
                <Row wrap>
                  <Badge label={tm(m.status)} tone={m.status === 'COMPLETED' ? 'success' : m.status === 'IN_PROGRESS' ? 'brand' : 'muted'} />
                  {pendingFor(ob.data, m.id).length > 0 && <Badge tone="warning" label={t('common.pendingBadge')} />}
                  {dist != null && <Badge label={dist > 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} />}
                </Row>
                <P small muted numberOfLines={1}>{addressOf(b)}</P>
              </Card>
            ))}
          </View>
          <Button variant="secondary" title={t('field.stock')} onPress={() => router.push('/field/stock')} />
        </>
      )}
    </Screen>
  );
}
