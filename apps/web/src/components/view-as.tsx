'use client';
import type { RoleSide } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Eye, LogOut, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Dialog } from '@/components/ui/dialog';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName, initials } from '@/lib/format';
import type { Me } from '@/lib/types';

type Candidate = {
  id: string;
  name: string;
  side: RoleSide;
  systemKey: string | null;
  users: { id: string; firstName: string; lastName: string }[];
};

/**
 * 20.12.2026 "Kullanıcı gözüyle bak" (yalnız kurucu; docs/01 §3): önce rol, sonra kişi seçilir; program o kişinin
 * menüsü ve yetkisiyle salt okunur açılır. Önbellek temiz kalsın diye sayfa baştan yüklenir.
 */
export function ViewAsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const t = useTranslations('viewAs');
  const errorText = useErrorText();
  const [roleId, setRoleId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['view-as', 'candidates'],
    queryFn: () => api<Candidate[]>('/auth/view-as/candidates'),
    enabled: open,
    staleTime: 0,
  });
  const role = data?.find((r) => r.id === roleId) ?? null;
  const users = useMemo(() => {
    const s = q.trim().toLocaleLowerCase('tr');
    return (role?.users ?? []).filter((u) => !s || fullName(u).toLocaleLowerCase('tr').includes(s));
  }, [role, q]);

  const start = async (userId: string) => {
    setBusy(userId);
    try {
      await post('/auth/view-as', { userId });
      window.location.assign('/');
    } catch (e) {
      toast.error(errorText(e));
      setBusy(null);
    }
  };

  const close = (v: boolean) => {
    onOpenChange(v);
    if (!v) {
      setRoleId(null);
      setQ('');
    }
  };

  const sides: RoleSide[] = ['COMPANY', 'CUSTOMER'];
  return (
    <Dialog open={open} onOpenChange={close} icon={<Eye />} title={role ? t('pickUser', { role: role.name }) : t('title')} description={role ? undefined : t('text')}>
      <div className="flex flex-col gap-4 px-5 py-4 sm:px-6">
        {isLoading && <p className="text-sm text-muted">{t('loading')}</p>}
        {!role &&
          data &&
          sides.map((side) => {
            const list = data.filter((r) => r.side === side);
            if (!list.length) return null;
            return (
              <section key={side} className="flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{t(`side.${side}`)}</h3>
                <ul className="flex flex-col overflow-hidden rounded-xl border border-line">
                  {list.map((r) => (
                    <li key={r.id} className="border-b border-line last:border-b-0">
                      <button
                        type="button"
                        disabled={!r.users.length}
                        onClick={() => setRoleId(r.id)}
                        className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="flex-1 font-medium">{r.name}</span>
                        <span className="text-sm text-muted">{r.users.length ? t('count', { count: r.users.length }) : t('none')}</span>
                        {r.users.length > 0 && <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        {role && (
          <>
            <button type="button" onClick={() => (setRoleId(null), setQ(''))} className="inline-flex items-center gap-1 self-start text-sm font-medium text-brand">
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              {t('backToRoles')}
            </button>
            {role.users.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input className="ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} />
              </div>
            )}
            <ul className="flex flex-col overflow-hidden rounded-xl border border-line">
              {users.map((u) => (
                <li key={u.id} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void start(u.id)}
                    className="flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-canvas disabled:opacity-60"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-strong">{initials(u)}</span>
                    <span className="flex-1 font-medium">{fullName(u)}</span>
                    {busy === u.id ? <span className="text-sm text-muted">{t('opening')}</span> : <Eye className="size-4 text-muted" aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-[13px] text-muted">{t('readOnlyNote')}</p>
      </div>
    </Dialog>
  );
}

/** Kip açıkken her sayfanın üstünde sabit turuncu bant: kimin gözüyle bakıldığı ve "Kendi hesabıma dön". */
export function ViewAsBanner({ me }: { me: Me }) {
  const t = useTranslations('viewAs');
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  if (!me.viewAs) return null;
  const roles = me.roles.map((r) => r.name).join(', ');
  const stop = async () => {
    setBusy(true);
    try {
      await post('/auth/view-as/stop');
      window.location.assign('/');
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
    }
  };
  return (
    <div role="status" data-testid="view-as-banner" className="sticky top-16 z-20 flex items-center gap-2.5 border-b border-warning/40 bg-warning px-3 py-1.5 text-sm text-white sm:px-6 sm:py-2 print:hidden">
      <Eye className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="sr-only">{t('banner', { name: fullName(me.user), roles: roles })} · {t('readOnly')}</span>
        <span aria-hidden className="block truncate font-semibold">
          {fullName(me.user)} <span className="font-normal opacity-90">({roles})</span>
        </span>
        <span aria-hidden className="block truncate text-[12px] opacity-90">{t('bannerSub')}</span>
      </span>
      <Button size="sm" variant="secondary" className="h-9 shrink-0" loading={busy} onClick={() => void stop()} aria-label={t('stop')}>
        <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
        <span className="sm:hidden">{t('stopShort')}</span>
        <span className="max-sm:hidden">{t('stop')}</span>
      </Button>
    </div>
  );
}

/** Kip açıkken menüden de dönüş. */
export async function stopViewAs() {
  await post('/auth/view-as/stop');
  window.location.assign('/');
}
