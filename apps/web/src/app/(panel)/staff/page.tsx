'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CalendarOff, FileWarning, IdCard, KeyRound, MessageCircle, Phone, Plane, Plus, Search, ShieldCheck, Smartphone, TrendingUp, Users } from 'lucide-react';
import { whatsappLink } from '@artlift/shared';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useCan } from '@/lib/session';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile, StatTileRow } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { formatPhone, fullName, useDate } from '@/lib/format';
import { SortTh } from '@/components/ui/sort-th';
import { Avatar } from '@/components/ui/avatar';
import type { StaffListRow } from '@/lib/staff';
import { useSearchInUrl } from '@/lib/url-filters';

/**
 * Tek personel listesi (urun-30): personel kartları; hesap izni (user.read) olan aynı satırda son girişi de görür, kişinin
 * giriş/rol sayfasına menüden geçer. İzinler ayrıdır: hesap izni olmayana giriş bilgisi ve düğmeleri gelmez.
 */
export default function StaffListPage() {
  const t = useTranslations('hr.staff');
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useSearchInUrl();
  const list = useQuery({
    queryKey: ['staff', 'list', archived],
    queryFn: () => api<StaffListRow[]>(`/staff?archived=${archived}`),
  });
  // 24.12.2026 denetim (ekran-masaustu-para-10): bilgisayarda tablo; başlığa tıklayınca sıralanır (liste tek seferde gelir).
  const [sort, setSort] = useState('name');
  const f = useFormatter();
  const needle = q.trim().toLocaleLowerCase('tr');
  const digits = q.replace(/\D/g, '');
  const sortValue = (r: StaffListRow): string | number => {
    switch (sort.replace(/^-/, '')) {
      case 'title':
        return r.profile?.jobTitle ?? '';
      case 'role':
        return (r.roles ?? []).join(', ');
      case 'leave':
        return Number(r.leaveBalance ?? 0);
      case 'pending':
        return r.pendingRequests ?? 0;
      case 'assets':
        return r.openAssets ?? 0;
      case 'login':
        return r.account?.lastLoginAt ?? '';
      default:
        return fullName(r);
    }
  };
  const rows = (list.data ?? [])
    .filter((r) => !needle || fullName(r).toLocaleLowerCase('tr').includes(needle) || (digits.length >= 3 && r.phone.replace(/\D/g, '').includes(digits.replace(/^0/, ''))))
    .sort((a, b) => {
      const [x, y] = [sortValue(a), sortValue(b)];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr');
      return (sort.startsWith('-') ? -c : c) || fullName(a).localeCompare(fullName(b), 'tr');
    });
  const first = list.data?.[0];
  const cols = { leave: first?.leaveBalance !== undefined, pending: first?.pendingRequests !== undefined, assets: first?.openAssets !== undefined, login: first?.account !== undefined };
  const d = useDate();
  const tu = useTranslations('users');
  const lastLogin = (r: StaffListRow) => (r.account?.lastLoginAt ? d.dateTime(r.account.lastLoginAt) : tu('neverLoggedIn'));
  const dayCount = (v: string | null | undefined) => (v === null || v === undefined ? '—' : f.number(Number(v), { maximumFractionDigits: 1 }));
  const can = useCan();
  const tt = useTranslations('hr.staff.tab');
  const tm = useTranslations('recordMenu');
  // Basılı tutma menüsü (Cenk 22.12): personel kartındaki sekmelerle aynı izinler.
  const menu = useRecordMenu<StaffListRow>((r) => {
    const wa = r.phone ? whatsappLink(r.phone) : null;
    return {
      title: fullName(r),
      subtitle: r.profile?.jobTitle || undefined,
      icon: <IdCard />,
      actions: [
        r.phone && { key: 'call', label: tm('call'), icon: <Phone />, href: `tel:${r.phone}` },
        wa && { key: 'wa', label: 'WhatsApp', icon: <MessageCircle />, href: wa, newTab: true },
        (can('attendance.read') || can('attendance.manage')) && { key: 'timesheet', label: tt('timesheet'), icon: <CalendarClock />, href: `/staff/${r.id}?tab=timesheet` },
        (can('leave.read') || can('leave.approve') || can('staff.manage')) && { key: 'leave', label: tt('leave'), icon: <Plane />, href: `/staff/${r.id}?tab=leave` },
        can('user.read') && { key: 'account', label: t('account'), icon: <KeyRound />, href: `/users/${r.id}` },
        can('performance.read') && { key: 'performance', label: tt('performance'), icon: <TrendingUp />, href: `/staff/${r.id}?tab=performance` },
      ],
    };
  });
  const onLeave = list.data?.filter((r) => r.onLeaveToday).length ?? 0;
  const expired = list.data?.filter((r) => r.expiredDocuments > 0).length ?? 0;
  return (
    <div className="flex flex-col gap-6">
      {menu.element}
      <PageHeader
        icon={<IdCard />}
        title={t('title')}
        description={t('description')}
        actions={
          (can('user.read') || can('user.create')) && (
            <>
              {can('user.read') && (
                <LinkButton href="/users" variant="secondary">
                  <KeyRound className="size-4" aria-hidden />
                  {t('allAccounts')}
                </LinkButton>
              )}
              {can('user.read') && (
                <LinkButton href="/users/phones" variant="secondary">
                  <Smartphone className="size-4" aria-hidden />
                  {tu('phones.button')}
                </LinkButton>
              )}
              {can('user.create') && (
                <LinkButton href="/users/new">
                  <Plus className="size-4" aria-hidden />
                  {tu('new')}
                </LinkButton>
              )}
            </>
          )
        }
      />
      <StatTileRow className="sm:grid-cols-3">
        <StatTile icon={<Users />} label={t('count')} value={list.data?.length ?? '–'} />
        <StatTile icon={<CalendarOff />} label={t('onLeaveToday')} value={onLeave} tone="warning" />
        <StatTile
          icon={<FileWarning />}
          label={t('expiredDocs')}
          value={expired}
          tone="danger"
          alert={expired > 0}
        />
      </StatTileRow>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('search')}
              aria-label={t('search')}
              className="h-9 ps-9"
            />
          </div>
          <div role="tablist" className="flex gap-1 rounded-lg bg-canvas p-1">
            {[false, true].map((a) => (
              <button
                key={String(a)}
                role="tab"
                aria-selected={archived === a}
                onClick={() => setArchived(a)}
                className={`h-8 rounded-md px-3 text-sm font-medium ${archived === a ? 'bg-surface shadow-sm' : 'text-muted'}`}
              >
                {a ? t('archived') : t('active')}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : !rows.length ? (
          <EmptyState
            icon={<Users />}
            title={needle ? t('emptySearch') : archived ? t('emptyArchived') : t('empty')}
            description={needle || archived ? undefined : t('emptyHint')}
            action={
              needle ? (
                <ClearSearch onClear={() => setQ('')} />
              ) : (
                !archived && can('user.read') && <LinkButton href="/users" variant="secondary">{t('toUsers')}</LinkButton>
              )
            }
          />
        ) : (
          <>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm" data-testid="staff-table">
              <thead className="border-b border-line text-xs">
                <tr>
                  <SortTh k="name" sort={sort} onSort={setSort}>{t('col.name')}</SortTh>
                  <SortTh k="title" sort={sort} onSort={setSort}>{t('col.title')}</SortTh>
                  <th scope="col" className="px-4 py-2.5 text-start font-medium text-muted">{t('col.phone')}</th>
                  <SortTh k="role" sort={sort} onSort={setSort}>{t('col.role')}</SortTh>
                  {cols.leave && <SortTh k="leave" sort={sort} onSort={setSort} end firstDesc>{t('col.leave')}</SortTh>}
                  {cols.pending && <SortTh k="pending" sort={sort} onSort={setSort} end firstDesc>{t('col.pending')}</SortTh>}
                  {cols.assets && <SortTh k="assets" sort={sort} onSort={setSort} end firstDesc>{t('col.assets')}</SortTh>}
                  {cols.login && <SortTh k="login" sort={sort} onSort={setSort} firstDesc>{tu('col.lastLogin')}</SortTh>}
                  <th scope="col" className="w-10">
                    <span className="sr-only">{tm('more', { name: '' })}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id} {...menu.bind(r)} className="relative hover:bg-canvas/60">
                    <td className="px-4 py-2.5">
                      <Link href={`/staff/${r.id}`} className="flex items-center gap-3 font-medium after:absolute after:inset-0">
                        <Avatar user={r} size="md" />
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate">{fullName(r)}</span>
                          {r.onLeaveToday && <Badge tone="warning">{t('onLeaveBadge')}</Badge>}
                          {r.expiredDocuments > 0 && <Badge tone="danger">{t('expiredBadge', { count: r.expiredDocuments })}</Badge>}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-muted">{r.profile?.jobTitle || (r.profile ? '—' : t('noProfile'))}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums">
                      {r.phone ? (
                        <a href={`tel:${r.phone}`} className="relative z-10 hover:underline">
                          {formatPhone(r.phone)}
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted">{(r.roles ?? []).join(', ') || '—'}</td>
                    {cols.leave && <td className="px-4 py-2.5 text-end tabular-nums">{dayCount(r.leaveBalance)}</td>}
                    {cols.pending && (
                      <td className="px-4 py-2.5 text-end tabular-nums">{r.pendingRequests ? <Badge tone="warning">{r.pendingRequests}</Badge> : <span className="text-muted">—</span>}</td>
                    )}
                    {cols.assets && <td className="px-4 py-2.5 text-end tabular-nums">{r.openAssets ? r.openAssets : <span className="text-muted">—</span>}</td>}
                    {cols.login && (
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted" data-testid="staff-last-login">
                        <span className="inline-flex items-center gap-1.5">
                          {lastLogin(r)}
                          {r.account?.totpEnabled && <ShieldCheck className="size-3.5 text-success" aria-label={tu('twoFactorOn')} />}
                        </span>
                      </td>
                    )}
                    <td className="pe-2 text-muted">{menu.button(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line lg:hidden">
            {rows.map((r) => (
              <li key={r.id} {...menu.bind(r)} className="flex items-center pe-2 hover:bg-canvas">
                <Link href={`/staff/${r.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                  <Avatar user={r} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{fullName(r)}</span>
                    <span className="block truncate text-[0.8125rem] text-muted">
                      {r.profile?.jobTitle || (r.profile ? (r.roles ?? []).join(', ') : t('noProfile'))}
                    </span>
                  </span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {r.onLeaveToday && <Badge tone="warning">{t('onLeaveBadge')}</Badge>}
                    {r.expiredDocuments > 0 && (
                      <Badge tone="danger">{t('expiredBadge', { count: r.expiredDocuments })}</Badge>
                    )}
                  </span>
                </Link>
                {menu.button(r)}
              </li>
            ))}
          </ul>
          </>
        )}
      </Card>
    </div>
  );
}
