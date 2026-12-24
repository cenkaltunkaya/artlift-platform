'use client';
import { useQuery } from '@tanstack/react-query';
import { BellOff, BellRing, CloudUpload, Monitor, Smartphone, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { BackLink } from '@/components/registry/back-link';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName, useDate } from '@/lib/format';
import { PENDING_STALE_MS, type PushSummaryRow } from '@/lib/messages';
import type { Page, User } from '@/lib/types';

/** Etkin personelin tamamı (sayfa sayfa; personel sayısı küçüktür). */
async function allActiveStaff(): Promise<User[]> {
  const out: User[] = [];
  let cursor = '';
  for (let i = 0; i < 20; i++) {
    const p = new URLSearchParams({ status: 'ACTIVE', limit: '100' });
    if (cursor) p.set('cursor', cursor);
    const page = await api<Page<User>>(`/users?${p}`);
    out.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out.filter((u) => u.roleAssignments.some((r) => r.role.side === 'COMPANY'));
}

const STATUS_TONE = { ON: 'success', OFF: 'danger', UNSUPPORTED: 'warning' } as const;

/**
 * Aşama 14 (docs/01 B.11, kabul 9): ofisin "Telefonlar" listesi — kimde uygulama var, sürümü, son görülme, bildirim
 * açık mı, telefonda gönderilmemiş kayıt sayısı. Personeli kapatmadan (tüm oturumları kapat) önce buraya bakılır.
 */
export default function PhonesPage() {
  const t = useTranslations('users.phones');
  const tp = useTranslations('users.push');
  const d = useDate();
  const users = useQuery({ queryKey: ['users', 'phones', 'staff'], queryFn: allActiveStaff, staleTime: 60_000 });
  const push = useQuery({ queryKey: ['push-subscriptions', 'summary'], queryFn: () => api<PushSummaryRow[]>('/push-subscriptions/summary'), staleTime: 30_000, refetchInterval: 60_000 });
  const byUser = new Map((push.data ?? []).map((r) => [r.userId, r]));
  const now = Date.now();

  const rows = (users.data ?? [])
    .map((u) => ({ u, s: byUser.get(u.id) ?? null }))
    .sort((a, b) => (b.s?.app?.pendingCount ?? 0) - (a.s?.app?.pendingCount ?? 0) || fullName(a.u).localeCompare(fullName(b.u), 'tr'));
  const withApp = rows.filter((r) => r.s?.app).length;
  const pendingTotal = rows.reduce((n, r) => n + (r.s?.app?.pendingCount ?? 0), 0);
  const off = rows.filter((r) => !(r.s && (r.s.subscriptions > 0 || r.s.app?.pushStatus === 'ON'))).length;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/users">{t('back')}</BackLink>
        <PageHeader icon={<Smartphone />} title={t('title')} description={t('description')} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile icon={<Smartphone />} label={t('stat.withApp')} value={users.data ? withApp : '—'} />
        <StatTile icon={<CloudUpload />} tone="warning" alert={pendingTotal > 0} label={t('stat.pending')} value={users.data ? pendingTotal : '—'} />
        <StatTile icon={<BellOff />} tone="danger" alert={off > 0} label={t('stat.off')} value={users.data ? off : '—'} />
      </div>
      <Card>
        {users.isLoading || push.isLoading ? (
          <div className="flex flex-col gap-3 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Smartphone />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map(({ u, s }) => {
              const app = s?.app ?? null;
              const stale = !!app?.oldestPendingAt && now - new Date(app.oldestPendingAt).getTime() > PENDING_STALE_MS;
              return (
                <li key={u.id} data-testid={`phone-row-${u.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <span className="min-w-0 flex-1 basis-56">
                    <Link href={`/users/${u.id}`} className="font-medium hover:text-brand hover:underline">
                      {fullName(u)}
                    </Link>
                    <span className="block text-[0.8125rem] text-muted">
                      {app ? (
                        <>
                          {t(`platform.${app.platform}`)} · <span className="ltr-nums">{t('version', { version: app.appVersion })}</span> · {t('lastSeen', { time: d.relative(app.lastSeenAt) })}
                          {app.devices > 1 && ` · ${t('devices', { count: app.devices })}`}
                        </>
                      ) : (
                        t('noApp')
                      )}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {app && (
                      <Badge tone={STATUS_TONE[app.pushStatus]}>
                        {app.pushStatus === 'ON' ? <BellRing className="size-3.5" aria-hidden /> : <BellOff className="size-3.5" aria-hidden />}
                        {t(`status.${app.pushStatus}`)}
                      </Badge>
                    )}
                    {app?.platform === 'IOS' && app.pushStatus === 'ON' && app.criticalAlerts && <Badge tone="brand">{t('critical')}</Badge>}
                    {app?.platform === 'ANDROID' && app.pushStatus === 'ON' && app.dndOverride && <Badge tone="brand">{t('dnd')}</Badge>}
                    {s && s.subscriptions > 0 && (
                      <Badge>
                        <Monitor className="size-3.5" aria-hidden />
                        {t('web', { count: s.subscriptions })}
                      </Badge>
                    )}
                    {!app && !(s && s.subscriptions > 0) && <Badge tone="danger">{tp('off')}</Badge>}
                    {app && app.pendingCount > 0 && (
                      <Badge tone={stale ? 'danger' : 'warning'}>
                        {stale && <TriangleAlert className="size-3.5" aria-hidden />}
                        {t('pending', { count: app.pendingCount })}
                        {app.oldestPendingAt && ` · ${d.relative(app.oldestPendingAt)}`}
                      </Badge>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
