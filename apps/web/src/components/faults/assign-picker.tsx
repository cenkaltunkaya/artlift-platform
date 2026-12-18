'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, ChevronDown, HardHat, Search, Star, UserRoundCog, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName, initials } from '@/lib/format';
import { useCan } from '@/lib/session';

export type StaffOption = { id: string; firstName: string; lastName: string; field?: boolean };
type OnCallNow = { user: { id: string } | null; onLeave: boolean };

const norm = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '');

/**
 * 33. tur (kullanıcı denemesi): "Kime atansın?" ~100 kişilik, ofis ve yetkililer dahil düz bir listeydi.
 * Şimdi: arama kutusu, üstte önerilenler (asansörün arıza/bakım teknisyeni, bu haftanın nöbetçisi), sonra sahadaki
 * personel; diğer personel kapalı bir bölümde. İzindekiler "izinde" etiketiyle en sona iner.
 */
export function AssignPicker({
  staff,
  onLeave,
  current,
  faultTechnicianId,
  maintenanceTechnicianId,
  onPick,
}: {
  staff: StaffOption[];
  onLeave: Set<string>;
  current: { id: string } | null;
  faultTechnicianId?: string | null;
  maintenanceTechnicianId?: string | null;
  onPick: (userId: string) => Promise<void> | void;
}) {
  const t = useTranslations('faults.assignPicker');
  const tf = useTranslations('faults');
  const can = useCan();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [others, setOthers] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const query = norm(useDeferredValue(q.trim()));
  const onCall = useQuery({ queryKey: ['on-call', 'now'], queryFn: () => api<OnCallNow>('/on-call/now'), enabled: open && can('oncall.read'), staleTime: 60_000 });

  const reasons = new Map<string, { icon: ReactNode; text: string }[]>();
  const add = (id: string | null | undefined, icon: ReactNode, text: string) => {
    if (!id) return;
    reasons.set(id, [...(reasons.get(id) ?? []), { icon, text }]);
  };
  add(faultTechnicianId, <HardHat />, t('reason.fault'));
  add(maintenanceTechnicianId, <Wrench />, t('reason.maintenance'));
  if (onCall.data?.user && !onCall.data.onLeave) add(onCall.data.user.id, <CalendarClock />, t('reason.onCall'));

  const pool = staff.filter((s) => s.id !== current?.id && (!query || norm(`${s.firstName} ${s.lastName}`).includes(query)));
  const byLeave = (a: StaffOption, b: StaffOption) => Number(onLeave.has(a.id)) - Number(onLeave.has(b.id));
  const suggested = pool.filter((s) => reasons.has(s.id)).sort(byLeave);
  const field = pool.filter((s) => !reasons.has(s.id) && s.field).sort(byLeave);
  const rest = pool.filter((s) => !reasons.has(s.id) && !s.field).sort(byLeave);
  // Aramada eşleşen herkes görünür; aramasızken ofis/yetkili kapalı bölümde.
  const showRest = others || !!query || (!suggested.length && !field.length);

  const pick = async (id: string) => {
    setBusy(id);
    try {
      await onPick(id);
      setOpen(false);
      setQ('');
    } finally {
      setBusy(null);
    }
  };

  const row = (s: StaffOption) => {
    const away = onLeave.has(s.id);
    const why = reasons.get(s.id);
    return (
      <li key={s.id}>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void pick(s.id)}
          className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-start transition-colors hover:bg-canvas disabled:opacity-60', away && 'opacity-70')}
        >
          <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold', s.field ? 'bg-brand-soft text-brand' : 'bg-canvas text-muted')}>
            {initials(s)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{fullName(s)}</span>
            {(why || away) && (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                {why?.map((w) => (
                  <span key={w.text} className="inline-flex items-center gap-1 text-brand [&>svg]:size-3.5">
                    {w.icon}
                    {w.text}
                  </span>
                ))}
                {away && <span className="font-medium text-warning">{t('onLeave')}</span>}
              </span>
            )}
          </span>
          {busy === s.id && <span className="text-xs text-muted">…</span>}
        </button>
      </li>
    );
  };

  return (
    <>
      <Button size="sm" variant={current ? 'secondary' : 'primary'} onClick={() => setOpen(true)}>
        <UserRoundCog className="size-4" aria-hidden />
        {current ? tf('reassign') : tf('assignTo')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={current ? tf('reassign') : tf('assignTo')} description={t('description')} icon={<UserRoundCog />} size="md">
        <div className="flex flex-col gap-4">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" autoComplete="off" />
          </div>
          {suggested.length > 0 && (
            <section aria-labelledby="assign-suggested">
              <h3 id="assign-suggested" className="mb-1 flex items-center gap-1.5 px-2.5 text-xs font-semibold tracking-wide text-muted uppercase">
                <Star className="size-3.5" aria-hidden />
                {t('suggested')}
              </h3>
              <ul>{suggested.map(row)}</ul>
            </section>
          )}
          {field.length > 0 && (
            <section aria-labelledby="assign-field">
              <h3 id="assign-field" className="mb-1 px-2.5 text-xs font-semibold tracking-wide text-muted uppercase">
                {t('field', { count: field.length })}
              </h3>
              <ul>{field.map(row)}</ul>
            </section>
          )}
          {rest.length > 0 &&
            (showRest ? (
              <section aria-labelledby="assign-rest">
                <h3 id="assign-rest" className="mb-1 px-2.5 text-xs font-semibold tracking-wide text-muted uppercase">
                  {t('others', { count: rest.length })}
                </h3>
                <ul>{rest.map(row)}</ul>
              </section>
            ) : (
              <button type="button" onClick={() => setOthers(true)} className="flex items-center gap-1.5 self-start px-2.5 text-sm font-medium text-brand hover:underline">
                <ChevronDown className="size-4" aria-hidden />
                {t('showOthers', { count: rest.length })}
              </button>
            ))}
          {!pool.length && <p className="px-2.5 text-sm text-muted">{t('none')}</p>}
        </div>
      </Dialog>
    </>
  );
}
