'use client';
import { TECHNICIAN_PICKER_PERMISSIONS } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Check, ChevronDown, HardHat, Search, Star, UserRoundCog, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { fullName } from '@/lib/format';
import { Avatar } from '@/components/ui/avatar';
import { useDay } from '@/lib/quotes';
import { useCan } from '@/lib/session';

export type StaffOption = { id: string; firstName: string; lastName: string; field?: boolean; photoFileId?: string | null };
/** 19.12.2026: staff-options?workload=true — izin (aralıkla çakışan onaylı izin) ve üstündeki açık işler. */
export type TechnicianOption = StaffOption & {
  onLeave?: boolean;
  leave?: { startDate: string; endDate: string } | null;
  openFaults?: number;
  openWorkOrders?: number;
  todayMaintenance?: number;
};
type OnCallNow = { user: { id: string } | null; onLeave: boolean };
type Reason = { icon: ReactNode; text: string };

const norm = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '');

/**
 * Tek teknisyen seçicinin verisi. `from`/`to` verilirse izin o günlerle (yoksa bugünle) karşılaştırılır.
 * Önbellek anahtarı aralığı içerir; aynı aralıktaki bütün seçiciler tek istek kullanır.
 */
export function useTechnicianOptions({ enabled = true, from, to }: { enabled?: boolean; from?: string | null; to?: string | null } = {}) {
  const ok = (v?: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const f = ok(from) ? from! : '';
  const t = ok(to) && (!f || to! >= f) ? to! : '';
  // İş yükünü yalnız atama/planlama izni olan görür; izni olmayan (ör. teknisyen) için istek hiç yapılmaz, yalnız adlar
  // istenir (denetim 24.12.2026, ekran-tablet-18: her açılışta boşuna 403 kaydı düşüyordu).
  const can = useCan();
  const workload = TECHNICIAN_PICKER_PERMISSIONS.some((p) => can(p));
  return useQuery({
    queryKey: ['staff-options', 'workload', f, t],
    queryFn: async () => {
      if (!workload) return api<TechnicianOption[]>('/elevators/staff-options');
      const p = new URLSearchParams({ workload: 'true' });
      if (f) p.set('from', f);
      if (t) p.set('to', t);
      try {
        return await api<TechnicianOption[]>(`/elevators/staff-options?${p}`);
      } catch (e) {
        // İş yükünü görme izni yoksa (403) yalnız adlarla devam edilir.
        if (e instanceof ApiError && e.status === 403) return api<TechnicianOption[]>('/elevators/staff-options');
        throw e;
      }
    },
    enabled,
    staleTime: 60_000,
  });
}

/** Önerilen kişiler: asansörün arıza/bakım teknisyeni ve (yetki varsa) bu haftanın nöbetçisi. */
function useReasons(open: boolean, faultTechnicianId?: string | null, maintenanceTechnicianId?: string | null, withOnCall = false) {
  const t = useTranslations('faults.assignPicker');
  const can = useCan();
  const onCall = useQuery({ queryKey: ['on-call', 'now'], queryFn: () => api<OnCallNow>('/on-call/now'), enabled: open && withOnCall && can('oncall.read'), staleTime: 60_000 });
  const reasons = new Map<string, Reason[]>();
  const add = (id: string | null | undefined, icon: ReactNode, text: string) => {
    if (!id) return;
    reasons.set(id, [...(reasons.get(id) ?? []), { icon, text }]);
  };
  add(faultTechnicianId, <HardHat />, t('reason.fault'));
  add(maintenanceTechnicianId, <Wrench />, t('reason.maintenance'));
  if (withOnCall && onCall.data?.user && !onCall.data.onLeave) add(onCall.data.user.id, <CalendarClock />, t('reason.onCall'));
  return reasons;
}

/** Kişinin satırındaki kısa yük metni: "2 arıza · 1 iş emri · bugün 3 bakım" / "Açık işi yok". */
export function LoadText({ o }: { o: TechnicianOption }) {
  const t = useTranslations('faults.assignPicker.load');
  if (o.openFaults === undefined) return null;
  const parts = [
    o.openFaults ? t('faults', { count: o.openFaults }) : null,
    o.openWorkOrders ? t('workOrders', { count: o.openWorkOrders }) : null,
    o.todayMaintenance ? t('maintenance', { count: o.todayMaintenance }) : null,
  ].filter(Boolean);
  return <span className="text-muted">{parts.length ? parts.join(' · ') : t('free')}</span>;
}

export function LeaveText({ o, ranged }: { o: TechnicianOption; ranged?: boolean }) {
  const t = useTranslations('faults.assignPicker');
  const day = useDay();
  if (!o.onLeave) return null;
  return (
    <span className="font-medium text-warning">
      {o.leave ? t('onLeaveRange', { from: day(o.leave.startDate), to: day(o.leave.endDate) }) : ranged ? t('onLeaveDays') : t('onLeave')}
    </span>
  );
}

/**
 * Pencere içeriği: arama, önerilenler, saha personeli. Yalnız saha personeli listelenir; seçili/şu anki kişi saha
 * personeli değilse de görünür. İzindekiler seçilebilir ama uyarılı ve en sonda.
 */
function TechnicianList({
  options,
  loading,
  selected,
  reasons,
  busy,
  ranged,
  multiple,
  onPick,
  hideIds = [],
}: {
  options: TechnicianOption[];
  loading: boolean;
  selected: string[];
  reasons: Map<string, Reason[]>;
  busy?: string | null;
  ranged?: boolean;
  multiple?: boolean;
  onPick: (id: string) => void;
  hideIds?: string[];
}) {
  const t = useTranslations('faults.assignPicker');
  const [q, setQ] = useState('');
  const query = norm(useDeferredValue(q.trim()));
  const pool = options.filter((s) => (s.field || selected.includes(s.id)) && !hideIds.includes(s.id) && (!query || norm(`${s.firstName} ${s.lastName}`).includes(query)));
  const byLeave = (a: TechnicianOption, b: TechnicianOption) => Number(!!a.onLeave) - Number(!!b.onLeave);
  const suggested = pool.filter((s) => reasons.has(s.id)).sort(byLeave);
  const field = pool.filter((s) => !reasons.has(s.id)).sort(byLeave);

  const row = (s: TechnicianOption) => {
    const why = reasons.get(s.id);
    const on = selected.includes(s.id);
    return (
      <li key={s.id}>
        <button
          type="button"
          disabled={!!busy}
          aria-pressed={multiple ? on : undefined}
          onClick={() => onPick(s.id)}
          className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-start transition-colors hover:bg-canvas disabled:opacity-60', on && 'bg-brand-soft/60', s.onLeave && 'opacity-80')}
        >
          <Avatar user={s} size="md" tone={s.field ? 'soft' : 'muted'} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate font-medium">{fullName(s)}</span>
              {!multiple && on && <span className="shrink-0 text-xs text-muted">{t('current')}</span>}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              {why?.map((w) => (
                <span key={w.text} className="inline-flex items-center gap-1 text-brand [&>svg]:size-3.5">
                  {w.icon}
                  {w.text}
                </span>
              ))}
              <LoadText o={s} />
              <LeaveText o={s} ranged={ranged} />
            </span>
          </span>
          {multiple && (
            <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-md border', on ? 'border-brand bg-brand text-on-brand' : 'border-line')}>
              {on && <Check className="size-4" />}
            </span>
          )}
          {busy === s.id && <span className="text-xs text-muted">…</span>}
        </button>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="ps-9" autoComplete="off" />
      </div>
      {suggested.length > 0 && (
        <section aria-label={t('suggested')}>
          <h3 className="mb-1 flex items-center gap-1.5 px-2.5 text-xs font-semibold tracking-wide text-muted uppercase">
            <Star className="size-3.5" aria-hidden />
            {t('suggested')}
          </h3>
          <ul>{suggested.map(row)}</ul>
        </section>
      )}
      {field.length > 0 && (
        <section aria-label={t('field', { count: field.length })}>
          <h3 className="mb-1 px-2.5 text-xs font-semibold tracking-wide text-muted uppercase">{t('field', { count: field.length })}</h3>
          <ul>{field.map(row)}</ul>
        </section>
      )}
      {loading && <p className="px-2.5 text-sm text-muted">…</p>}
      {!loading && !pool.length && <p className="px-2.5 text-sm text-muted">{t('none')}</p>}
    </div>
  );
}

/**
 * Arıza ayrıntısında "Teknisyene ata / Başkasına devret": seçim anında atanır. Önerilenler (asansörün arıza/bakım
 * teknisyeni, bu haftanın nöbetçisi) üstte, sonra saha personeli; her kişide açık iş sayısı ve izin durumu.
 */
export function AssignPicker({
  current,
  faultTechnicianId,
  maintenanceTechnicianId,
  onPick,
  primary,
  open: openProp,
  onOpenChange,
}: {
  /** Verilirse düğme çizilmez; pencere dışarıdan açılır (basılı tutma menüsü). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  current: { id: string } | null;
  faultTechnicianId?: string | null;
  maintenanceTechnicianId?: string | null;
  onPick: (userId: string) => Promise<void> | void;
  /** Düğme vurgusu; verilmezse atanmamışta birincil. */
  primary?: boolean;
}) {
  const t = useTranslations('faults.assignPicker');
  const tf = useTranslations('faults');
  const [openState, setOpenState] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : openState;
  const setOpen = (o: boolean) => (controlled ? onOpenChange?.(o) : setOpenState(o));
  const [busy, setBusy] = useState<string | null>(null);
  const options = useTechnicianOptions({ enabled: open });
  const reasons = useReasons(open, faultTechnicianId, maintenanceTechnicianId, true);

  const pick = async (id: string) => {
    if (id === current?.id) return;
    setBusy(id);
    try {
      await onPick(id);
      setOpen(false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {!controlled && (
        <Button size="sm" variant={(primary ?? !current) ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>
          <UserRoundCog className="size-4" aria-hidden />
          {current ? tf('reassign') : tf('assignTo')}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen} title={current ? tf('reassign') : tf('assignTo')} description={t('description')} icon={<UserRoundCog />} size="md">
        {open && (
          <TechnicianList options={options.data ?? []} loading={options.isLoading} selected={current ? [current.id] : []} hideIds={current ? [current.id] : []} reasons={reasons} busy={busy} onPick={(id) => void pick(id)} />
        )}
      </Dialog>
    </>
  );
}

type SelectProps = {
  id?: string;
  describedBy?: string;
  value: string;
  onChange: (id: string) => void;
  /** Boş seçim metni ("Havuza düşsün", "Teknisyen yok"); verilmezse boş seçim sunulmaz. */
  emptyLabel?: string;
  /** Seçili kişinin adı (liste yüklenmeden gösterilir; kişi artık listede değilse de). */
  selectedName?: string | null;
  from?: string | null;
  to?: string | null;
  faultTechnicianId?: string | null;
  maintenanceTechnicianId?: string | null;
  withOnCall?: boolean;
  title?: string;
  disabled?: boolean;
  className?: string;
  /** Kayıtlı kişi listede yoksa (artık saha personeli/aktif değil) gösterilecek metin. */
  unknownLabel?: string;
  ariaLabel?: string;
};

/** Form alanı: seçili kişiyi gösteren düğme; ortak seçici pencerede açılır. Seçili kişi izindeyse altında uyarı. */
export function TechnicianSelect({ id, describedBy, value, onChange, emptyLabel, selectedName, from, to, faultTechnicianId, maintenanceTechnicianId, withOnCall, title, disabled, className, unknownLabel, ariaLabel }: SelectProps) {
  const t = useTranslations('faults.assignPicker');
  const [open, setOpen] = useState(false);
  const options = useTechnicianOptions({ enabled: open || (!!value && !selectedName), from, to });
  const reasons = useReasons(open, faultTechnicianId, maintenanceTechnicianId, withOnCall);
  const picked = options.data?.find((s) => s.id === value);
  const name = picked ? fullName(picked) : value ? (selectedName ?? (options.isSuccess && unknownLabel ? unknownLabel : '…')) : (emptyLabel ?? t('choose'));
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <button
        id={id}
        type="button"
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="flex h-10 w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 text-start text-[15px] transition-colors hover:border-muted/50 focus:border-brand focus:ring-3 focus:ring-brand/15 focus:outline-none disabled:bg-canvas disabled:text-muted"
      >
        <span className={cn('min-w-0 flex-1 truncate', !value && 'text-muted')}>{name}</span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
      {picked && (picked.onLeave || picked.openFaults !== undefined) && (
        <span className="flex flex-wrap gap-x-2 text-xs">
          <LoadText o={picked} />
          <LeaveText o={picked} ranged={!!from} />
        </span>
      )}
      <Dialog open={open} onOpenChange={setOpen} title={title ?? t('chooseTitle')} description={t('description')} icon={<UserRoundCog />} size="md">
        {open && (
          <div className="flex flex-col gap-3">
            {emptyLabel && (
              <button type="button" onClick={() => {
                  onChange('');
                  setOpen(false);
                }} className={cn('rounded-xl border border-dashed border-line px-3 py-2.5 text-start text-sm hover:bg-canvas', !value && 'border-brand bg-brand-soft/60')}>
                {emptyLabel}
              </button>
            )}
            <TechnicianList
              options={options.data ?? []}
              loading={options.isLoading}
              selected={value ? [value] : []}
              reasons={reasons}
              ranged={!!from}
              onPick={(pid) => {
                onChange(pid);
                setOpen(false);
              }}
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** Çoklu seçim (iş emri yardımcıları): seçilenler düğmede adlarıyla; pencerede işaretlenir, "Tamam" ile kapanır. */
export function TechnicianMultiSelect({ values, onChange, exclude = [], from, to, label, names = {} }: { values: string[]; onChange: (ids: string[]) => void; exclude?: string[]; from?: string | null; to?: string | null; label: string; names?: Record<string, string> }) {
  const t = useTranslations('faults.assignPicker');
  const [open, setOpen] = useState(false);
  const options = useTechnicianOptions({ enabled: open || values.length > 0, from, to });
  const reasons = new Map<string, Reason[]>();
  const shown = values.filter((v) => !exclude.includes(v));
  const nameOf = (v: string) => {
    const o = options.data?.find((s) => s.id === v);
    return o ? fullName(o) : (names[v] ?? '…');
  };
  const away = (options.data ?? []).filter((o) => shown.includes(o.id) && o.onLeave);
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={label}
        onClick={() => setOpen(true)}
        className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-start text-[15px] hover:border-muted/50 focus:border-brand focus:ring-3 focus:ring-brand/15 focus:outline-none"
      >
        <span className={cn('min-w-0 flex-1', !shown.length && 'text-muted')}>{shown.length ? shown.map(nameOf).join(', ') : t('noneSelected')}</span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
      {away.length > 0 && (
        <span className="flex flex-col text-xs">
          {away.map((o) => (
            <span key={o.id}>
              {fullName(o)}: <LeaveText o={o} ranged={!!from} />
            </span>
          ))}
        </span>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={label}
        description={t('description')}
        icon={<UserRoundCog />}
        size="md"
        footer={<Button onClick={() => setOpen(false)}>{t('done')}</Button>}
      >
        {open && (
          <TechnicianList
            multiple
            options={options.data ?? []}
            loading={options.isLoading}
            selected={shown}
            hideIds={exclude}
            reasons={reasons}
            ranged={!!from}
            onPick={(pid) => onChange(shown.includes(pid) ? shown.filter((x) => x !== pid) : [...shown, pid])}
          />
        )}
      </Dialog>
    </div>
  );
}
