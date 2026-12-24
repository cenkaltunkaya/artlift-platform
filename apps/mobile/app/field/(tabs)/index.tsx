import { distanceM } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { StatusBanners } from '../../../src/components/banners';
import { addressOf, elevatorTitle, pendingFor, useOutbox, usePackage } from '../../../src/field/data';
import { AttendanceCard } from '../../../src/field/attendance-card';
import { withLocalProgress } from '../../../src/field/local-state';
import { localNewFaults } from '../../../src/field/new-fault';
import { packageAge } from '../../../src/field/package-age';
import { PendingFaultCard } from '../../../src/field/pending-fault-card';
import { usePlanDates } from '../../../src/field/plan-dates';
import { todayRows } from '../../../src/field/today-list';
import { directionsUrl, formatPhone, maintenanceTapTarget, planChip, planRank, telUrl, type PlanChip } from '../../../src/field/today';
import { useLocale } from '../../../src/i18n';
import { dateTime, day, hhmm, todayIso } from '../../../src/lib/time';
import { T } from '../../../src/ui/theme';
import { Badge, Banner, Button, Card, Empty, H2, ListScreen, P, Row, Segmented } from '../../../src/ui/kit';
import { FaultTargetBadge } from '../../../src/components/fault-target';

/** Teknisyen "Bugün": telefondaki paketten (çekimsiz de açılır). */
export default function Today() {
  const { syncNow, syncing, services, online, session } = useApp();
  const t = useTranslations('mobile');
  const tp = useTranslations('maintenance.plan');
  const tt = useTranslations('dashboard.today');
  const perms = session.status === 'signedIn' ? session.me.permissions : [];
  const canSkipQr = perms.includes('maintenance.skip_qr');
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
  // 24.12.2026: çekimsiz açılan, henüz numarası verilmemiş arızalar (geçici satır; gerçek arıza gelince kalkar).
  const newFaults = useMemo(() => (pkg ? localNewFaults(ob.data, pkg) : []), [pkg, ob.data]);
  const age = packageAge(view?.lastSync);
  // Havuzdaki mahsur arıza uyarısı (çekim varsa; havuz ekranıyla aynı uç ve önbellek).
  const pool = useQuery({
    queryKey: ['faults-mine'],
    queryFn: () =>
      services.api.get<{ pool: { id: string; trapped: boolean }[]; mine?: { id: string; reporterName: string; reporterPhone: string | null }[] }>('/faults/mine'),
    enabled: online && !!pkg,
  });
  // Bildiren kişinin telefonu (web kartındaki "Ara"); çekimsizse binanın yöneticisi.
  const reporters = useMemo(() => new Map((pool.data?.mine ?? []).map((f) => [f.id, f])), [pool.data]);
  const planDates = usePlanDates(!!pkg && perms.includes('maintenance.perform'));
  const today = todayIso();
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
      const chip = planChip(m, planDates.data?.[m.id], today);
      return { m, e, b, dist, chip };
    });
    const rank = { IN_PROGRESS: 0, PLANNED: 1, COMPLETED: 2 } as const;
    // Aynı durumda gecikenler önce (web "Gecikti" etiketiyle aynı kural), sonra bölge ve kod.
    return rows.sort((a, b) =>
      sort === 'nearest' && a.dist != null && b.dist != null && a.m.status === b.m.status
        ? a.dist - b.dist
        : rank[a.m.status] - rank[b.m.status] ||
          planRank(a.chip) - planRank(b.chip) ||
          (a.b?.region ?? '').localeCompare(b.b?.region ?? '') ||
          (a.e?.code ?? '').localeCompare(b.e?.code ?? ''),
    );
  }, [local, view, sort, here, planDates.data, today]);
  const rules = pkg?.templates.maintenanceRules;
  const chipLabel = (c: NonNullable<PlanChip>) => {
    if (c.kind === 'carriedOver')
      return `${tp('overdue')} · ${tp('carriedOver', { month: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(`${c.period}-01T00:00:00Z`)) })}`;
    const d = c.kind === 'today' ? tp('when.TODAY') : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' }).format(new Date(`${c.date}T00:00:00Z`));
    return c.kind === 'overdue' ? `${tp('overdue')} · ${d}` : d;
  };
  const openMaintenance = (id: string, status: string, code: string | undefined) => {
    // QR zorunlu ve kodla başlatma yetkisi yoksa doğrudan kamera (bakım ekranında "QR okut" çıkmazı olmasın).
    if (rules && maintenanceTapTarget(status, rules.qrRequired, canSkipQr) === 'scan') router.push({ pathname: '/field/scan', params: { expect: code ?? '' } });
    else router.push(`/field/${id}`);
  };

  const done = local?.maintenances.filter((m) => m.status === 'COMPLETED').length ?? 0;

  const [showCompleted, setShowCompleted] = useState(false);
  // mobil-17: bakım listesi "görünen kadarını çiz" yöntemiyle çizilir; tamamlananlar kapalı gelir.
  const rows = useMemo(() => (pkg && local ? todayRows(maint, showCompleted) : []), [pkg, local, maint, showCompleted]);

  const header = (
    <>
      <StatusBanners />
      <AttendanceCard />
      <Row style={{ justifyContent: 'space-between' }}>
        <P small muted>{view?.lastSync ? t('common.lastSync', { time: age && !age.sameDay ? dateTime(view.lastSync, locale) : hhmm(view.lastSync, locale) }) : t('common.neverSynced')}</P>
        <Button small variant="ghost" title={t('common.refresh')} onPress={refresh} loading={syncing} />
      </Row>
      {/* Liste saatlerdir yenilenemediyse (çekim yok) teknisyen eski bilgiye baktığını bilsin. */}
      {pkg && age?.stale && <Banner tone="warning" testID="package-stale" text={t(age.unit === 'days' ? 'common.staleDays' : 'common.staleHours', { count: age.count })} />}
      {pending > 0 && <Banner tone="brand" text={t('field.pendingCount', { count: pending })} onPress={() => router.push('/field/outbox')} />}
      {unprocessed > 0 && <Banner tone="danger" text={t('field.unprocessedCount', { count: unprocessed })} onPress={() => router.push('/field/outbox')} />}
      {poolTrapped && <Banner tone="danger" text={t('field.poolTrapped')} onPress={() => router.push('/field/faults')} testID="pool-trapped" />}
      {!pkg && !p.isLoading && <Card tone="warning"><P>{t('field.noPackage')}</P></Card>}

      {pkg && (perms.includes('fault.open') || perms.includes('payment.collect')) && (
        <Row gap={T.space.sm}>
          {perms.includes('fault.open') && <Button flex variant="secondary" title={t('field.mobileToday.openFault')} onPress={() => router.push('/field/new-fault')} testID="today-new-fault" />}
          {perms.includes('payment.collect') && <Button flex variant="secondary" title={t('field.mobileToday.collect')} onPress={() => router.push('/field/payments/new')} testID="today-collect" />}
        </Row>
      )}

      {pkg && local && (
        <>
          <H2>{t('field.myFaults')}</H2>
          {local.faults.length === 0 && newFaults.length === 0 && <Empty text={t('field.empty')} />}
          {newFaults.map((row) => (
            <PendingFaultCard key={row.clientId} row={row} view={view!} />
          ))}
          {local.faults.map((f) => {
            const e = view!.elevator(f.elevatorId);
            const b = e ? view!.building(e.buildingId) : undefined;
            const rep = reporters.get(f.id);
            const phone = rep?.reporterPhone ?? b?.managerPhone ?? null;
            const who = rep?.reporterPhone ? rep.reporterName : (b?.managerName ?? '');
            const maps = directionsUrl(b?.latitude, b?.longitude, Platform.OS);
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
                  {!f.closing && <FaultTargetBadge f={f} />}
                  {pendingFor(ob.data, f.id).length > 0 && <Badge tone="brand" label={t('common.pendingBadge')} />}
                </Row>
                <P small>{elevatorTitle(e, b)}</P>
                {f.description ? <P small muted numberOfLines={2}>{f.description}</P> : null}
                {(phone || maps) && (
                  <Row wrap gap={T.space.sm}>
                    {phone && (
                      <Button
                        small
                        variant="secondary"
                        title={who ? tt('callShort', { name: who }) : `${t('common.call')} ${formatPhone(phone)}`}
                        onPress={() => void Linking.openURL(telUrl(phone))}
                        testID={`fault-${f.number}-call`}
                      />
                    )}
                    {maps && <Button small variant="secondary" title={t('common.directions')} onPress={() => void Linking.openURL(maps)} testID={`fault-${f.number}-directions`} />}
                  </Row>
                )}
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
        </>
      )}
    </>
  );

  return (
    <ListScreen
      testID="field-today"
      refreshing={syncing}
      onRefresh={refresh}
      header={header}
      data={rows}
      keyExtractor={(x) => x.key}
      renderItem={(x) => {
        if (x.kind === 'completedToggle')
          return (
            <Button
              variant="ghost"
              testID="today-completed-toggle"
              title={t(x.open ? 'field.completedHide' : 'field.completedShow', { count: x.count })}
              onPress={() => setShowCompleted((v) => !v)}
            />
          );
        const { m, e, b, dist, chip } = x.row;
        return (
              <Card onPress={() => openMaintenance(m.id, m.status, e?.code)} tone={m.status === 'IN_PROGRESS' ? 'brand' : undefined} testID={`maintenance-${e?.code ?? m.id}`}>
                <Row wrap>
                  <P bold>{elevatorTitle(e, b)}</P>
                </Row>
                <Row wrap>
                  <Badge label={tm(m.status)} tone={m.status === 'COMPLETED' ? 'success' : m.status === 'IN_PROGRESS' ? 'brand' : 'muted'} />
                  {chip && <Badge label={chipLabel(chip)} tone={chip.kind === 'overdue' || chip.kind === 'carriedOver' ? 'danger' : chip.kind === 'today' ? 'brand' : 'muted'} />}
                  {pendingFor(ob.data, m.id).length > 0 && <Badge tone="warning" label={t('common.pendingBadge')} />}
                  {dist != null && <Badge label={dist > 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} />}
                </Row>
                <P small muted numberOfLines={1}>{addressOf(b)}</P>
              </Card>
        );
      }}
    />
  );
}
