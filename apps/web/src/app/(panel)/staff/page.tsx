'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CalendarOff, FileWarning, IdCard, MessageCircle, Phone, Plane, Search, TrendingUp, Users } from 'lucide-react';
import { whatsappLink } from '@artlift/shared';
import { useRecordMenu } from '@/components/ui/record-menu';
import { useCan } from '@/lib/session';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Input } from '@/components/ui/field';
import { Badge, Card, EmptyState, PageHeader, Skeleton, StatTile, StatTileRow } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { Avatar } from '@/components/ui/avatar';
import type { StaffListRow } from '@/lib/staff';
import { StaffTabs } from '@/components/section-tabs';
import { useSearchInUrl } from '@/lib/url-filters';

/** Personel kartları listesi: bugün izinde olanlar ve süresi geçmiş belgesi olanlar bir bakışta. */
export default function StaffListPage() {
  const t = useTranslations('hr.staff');
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useSearchInUrl();
  const list = useQuery({
    queryKey: ['staff', 'list', archived],
    queryFn: () => api<StaffListRow[]>(`/staff?archived=${archived}`),
  });
  const rows = (list.data ?? []).filter(
    (r) => !q.trim() || fullName(r).toLocaleLowerCase('tr').includes(q.trim().toLocaleLowerCase('tr')),
  );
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
        can('performance.read') && { key: 'performance', label: tt('performance'), icon: <TrendingUp />, href: `/staff/${r.id}?tab=performance` },
      ],
    };
  });
  const onLeave = list.data?.filter((r) => r.onLeaveToday).length ?? 0;
  const expired = list.data?.filter((r) => r.expiredDocuments > 0).length ?? 0;
  return (
    <div className="flex flex-col gap-6">
      {menu.element}
      <StaffTabs />
      <PageHeader icon={<IdCard />} title={t('title')} description={t('description')} />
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
          <EmptyState icon={<Users />} title={t('empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} {...menu.bind(r)} className="flex items-center pe-2 hover:bg-canvas">
                <Link href={`/staff/${r.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-1">
                  <Avatar user={r} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{fullName(r)}</span>
                    <span className="block truncate text-[13px] text-muted">
                      {r.profile?.jobTitle || (r.profile ? '' : t('noProfile'))}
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
        )}
      </Card>
    </div>
  );
}
