'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CloudUpload, LogIn, LogOut, MapPinOff, Timer } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { isValidElement, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { Alert, Badge, Card } from '@/components/ui/misc';
import { MobileTabSelect } from '@/components/ui/mobile-filters';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { currentPosition } from '@/lib/maintenance';
import { attendancePrompt, localParts } from '@artlift/shared';
import {
  flushAttendance,
  hm,
  newClientId,
  recordAttendance,
  shiftMonth,
  thisMonth,
  useAttendanceQueue,
  type AdvanceStatus,
  type AssetStatus,
  type AttendanceToday,
  type ExpenseStatus,
  type LeaveStatus,
} from '@/lib/staff';

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

const LEAVE_TONE: Record<LeaveStatus, Tone> = {
  REQUESTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};
const ADVANCE_TONE: Record<AdvanceStatus, Tone> = {
  REQUESTED: 'warning',
  APPROVED: 'brand',
  REJECTED: 'danger',
  PAID: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
};
const EXPENSE_TONE: Record<ExpenseStatus, Tone> = {
  SUBMITTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
};
const ASSET_TONE: Record<AssetStatus, Tone> = {
  IN_STOCK: 'success',
  ASSIGNED: 'brand',
  IN_REPAIR: 'warning',
  LOST: 'danger',
  SCRAPPED: 'neutral',
};

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  const t = useTranslations('hr.leaveStatus');
  return <Badge tone={LEAVE_TONE[status]}>{t(status)}</Badge>;
}
export function AdvanceStatusBadge({ status }: { status: AdvanceStatus }) {
  const t = useTranslations('hr.advanceStatus');
  return <Badge tone={ADVANCE_TONE[status]}>{t(status)}</Badge>;
}
export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  const t = useTranslations('hr.expenseStatus');
  return <Badge tone={EXPENSE_TONE[status]}>{t(status)}</Badge>;
}
export function AssetStatusBadge({ status }: { status: AssetStatus }) {
  const t = useTranslations('hr.assetStatus');
  return <Badge tone={ASSET_TONE[status]}>{t(status)}</Badge>;
}

/** Harcama türü: hazır anahtarlar çevrilir, firmanın yazdığı özel tür olduğu gibi gösterilir. */
export function useCategoryText() {
  const t = useTranslations('hr.expenseCategory');
  return (c: string) => (t.has(c) ? t(c) : c);
}

/** "7 sa 30 dk" */
export function useDuration() {
  const t = useTranslations('hr');
  return (minutes: number | null | undefined) => {
    if (minutes === null || minutes === undefined) return '—';
    const { h, m } = hm(Math.round(minutes));
    return t('duration', { h, m });
  };
}

/**
 * İzin günü sayısı: sunucu "1.0", "-1.5" gibi tek ondalıklı metin gönderir. Tam gün "1", yarım gün dilin ondalık
 * işaretiyle "1,5" yazılır (denetim 24.12.2026, ekran-telefon-17).
 */
export function useLeaveDays() {
  const f = useFormatter();
  return (v: string | number | null | undefined) => {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    return Number.isFinite(n) ? f.number(n, { maximumFractionDigits: 1 }) : String(v);
  };
}

/** Ay adı ("Aralık 2026"). */
export function useMonthLabel() {
  const f = useFormatter();
  return (month: string) =>
    f.dateTime(new Date(`${month}-01T12:00:00Z`), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Önceki / sonraki ay düğmeleri. `max` verilirse ilerisi kapalı. */
export function MonthPicker({
  month,
  onChange,
  max = thisMonth(),
}: {
  month: string;
  onChange: (m: string) => void;
  max?: string | null;
}) {
  const t = useTranslations('hr');
  const label = useMonthLabel();
  return (
    <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('prevMonth')}
        onClick={() => onChange(shiftMonth(month, -1))}
      >
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      </Button>
      <span className="min-w-32 text-center text-sm font-medium capitalize" aria-live="polite">
        {label(month)}
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('nextMonth')}
        disabled={!!max && month >= max}
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
      </Button>
    </div>
  );
}

/** Basit satır: etiket solda, değer sağda. */
export function InfoRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-end font-medium">{children}</span>
    </div>
  );
}

/** Sekme çubuğu: geniş ekranda satır, telefonda tek seçim düğmesi. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  text,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  text: (v: T) => ReactNode;
}) {
  return (
    <>
      {/* Telefonda yana kayan satır yerine tek seçim düğmesi (Cenk 19.12). */}
      <MobileTabSelect label={label} value={value} onChange={onChange} className="w-full max-w-none" tabs={tabs.map((v) => ({ key: v, label: textOf(text(v)) }))} />
      <div role="tablist" aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto px-1 max-lg:hidden">
        {tabs.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={value === v}
            onClick={() => onChange(v)}
            className={cn(
              'h-9 shrink-0 rounded-md px-3 text-sm font-medium whitespace-nowrap',
              value === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink',
            )}
          >
            {text(v)}
          </button>
        ))}
      </div>
    </>
  );
}

/** Sekme yazısı düz metin değilse (ör. sayı rozetli) seçim listesinde metin kısmı kullanılır. */
function textOf(n: ReactNode): string {
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(n)) return textOf(n.props.children);
  return '';
}

// ---------------------------------------------------------------- Günü başlat / Günü bitir

/**
 * Saha ekranının üstündeki giriş-çıkış kartı. Konum yalnızca dokunma anında bir kez alınır (alınamazsa "konumsuz").
 * Çekim yoksa kayıt telefonda bekler ve çekim gelince bir kez gönderilir.
 */
/**
 * `compact` (ofis/yetkili ana sayfası, 19.12.2026): telefonda tek satırlık şerit (durum + düğme); bilgisayarda kart aynı.
 * Saha personelinde büyük kart kalır.
 */
/** "Günü başlat / bitir" ortak durumu ve düğme işlemi (Benim işlerim kartı ve ana sayfa hatırlatması). */
function useAttendanceAction() {
  const t = useTranslations('hr.attendance');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const queue = useAttendanceQueue();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const today = useQuery({
    queryKey: ['attendance', 'today'],
    queryFn: () => api<AttendanceToday>('/attendance/today'),
    retry: false,
    // Ana sayfa açık kalırsa gün değişince mesai saati de tazelensin.
    refetchInterval: 10 * 60_000,
  });

  useEffect(() => {
    const flush = async () => {
      const n = await flushAttendance();
      if (n) {
        toast.success(t('sentLater', { count: n }));
        void qc.invalidateQueries({ queryKey: ['attendance'] });
      }
    };
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [qc, t]);

  // Kuyruktaki son kayıt sunucudaki durumu geçersiz kılar (çekimsiz "Günü başlat" denmişse düğme "Günü bitir" olur).
  const last = queue.at(-1);
  const checkedIn = last ? last.kind === 'CHECK_IN' : Boolean(today.data?.checkedIn);

  const record = async () => {
    setBusy(true);
    const kind = checkedIn ? 'CHECK_OUT' : 'CHECK_IN';
    const at = new Date().toISOString();
    const location = await currentPosition(8_000);
    try {
      const r = await recordAttendance({ clientId: newClientId(), kind, at, location });
      if (r.queued) toast.warning(t('queued'));
      else toast.success(kind === 'CHECK_IN' ? t('started') : t('ended'));
      if (!location) toast.info(t('noLocation'));
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Günü bitirmek eldivenle yanlışlıkla basılabiliyordu (kullanıcı denemesi): kısa onay sorulur.
  const tap = () =>
    checkedIn
      ? confirm({ title: t('endConfirm'), description: t('endConfirmText'), confirmLabel: t('end'), run: record })
      : void record();
  return { today, queue, checkedIn, busy, tap, dialog };
}

/** Dakikada bir yenilenen "şu an" (firmanın saat diliminde dakika ve tarih). */
function useLocalMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return localParts(now);
}

/**
 * Ana sayfa hatırlatması (24.12.2026, Cenk): mesai başlangıcına 15 dk kala "Günü başlat", bitişine 15 dk kala
 * "Günü bitir" belirgin kart olarak çıkar; basılınca ana sayfadan kalkar (Benim işlerim'deki kart hep durur).
 * Saatler kişinin kendi mesai saatidir (personel kartı > Mesai saatleri; boşsa firmanınki).
 */
export function AttendancePrompt() {
  const t = useTranslations('hr.attendance.prompt');
  const ta = useTranslations('hr.attendance');
  const { today, queue, checkedIn, busy, tap, dialog } = useAttendanceAction();
  const { minutes, date } = useLocalMinute();
  const p = today.data?.prompt;
  if (!p || !today.data) return dialog;
  const last = queue.at(-1);
  const sameDay = today.data.date === date;
  const kind = attendancePrompt({
    minutes,
    shift: sameDay ? p.shift : null,
    endTime: p.endTime,
    checkedIn,
    startedToday: sameDay && (p.startedToday || last?.kind === 'CHECK_IN'),
    onLeave: sameDay && p.onLeave,
    // Gün değiştiyse açık giriş artık dünden kalmadır.
    carriedOver: checkedIn && (p.carriedOver || !sameDay),
  });
  if (!kind) return dialog;
  const start = kind === 'start';
  const timeText = start ? p.shift?.start : (p.shift?.end ?? p.endTime);
  return (
    <>
      {dialog}
      {/* Card değil: cn() sınıf birleştirmez, Card'ın kenar/zemin rengi bu vurguyu ezerdi. */}
      <div
        data-testid="attendance-prompt"
        data-kind={kind}
        role="region"
        aria-label={start ? t('startTitle') : t('endTitle')}
        className={cn(
          'mb-6 flex min-w-0 flex-col gap-3 rounded-xl border-2 p-4 shadow-sm sm:flex-row sm:items-center sm:gap-5 sm:p-5',
          start ? 'border-brand/50 bg-brand-soft' : 'border-success/50 bg-success-soft',
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', start ? 'bg-brand text-on-brand' : 'bg-success text-white')}>
            {start ? <LogIn className="size-6" aria-hidden /> : <LogOut className="size-6" aria-hidden />}
          </span>
          <div className="min-w-0">
            <p className="text-base font-semibold">{start ? t('startTitle') : t('endTitle')}</p>
            <p className="text-sm text-muted tabular-nums">
              {start ? t('startText', { time: timeText ?? '' }) : t('endText', { time: timeText ?? '' })}
            </p>
            {queue.length > 0 && <p className="mt-1 text-xs text-warning">{ta('waiting', { count: queue.length })}</p>}
          </div>
        </div>
        <Button className="h-14 w-full text-base sm:h-12 sm:w-auto sm:px-8" variant={start ? 'primary' : 'secondary'} loading={busy} onClick={tap}>
          {start ? <LogIn className="size-5" aria-hidden /> : <LogOut className="size-5" aria-hidden />}
          {start ? ta('start') : ta('end')}
        </Button>
      </div>
    </>
  );
}

export function AttendanceCard({ compact = false }: { compact?: boolean } = {}) {
  const t = useTranslations('hr.attendance');
  const f = useFormatter();
  const { today, queue, checkedIn, busy, tap, dialog } = useAttendanceAction();
  const events = today.data?.events ?? [];
  const firstIn = events.find((e) => e.kind === 'CHECK_IN');
  const lastOut = [...events].reverse().find((e) => e.kind === 'CHECK_OUT');
  const time = (iso: string) =>
    f.dateTime(new Date(iso), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });

  const dayDone = !checkedIn && !!firstIn && !!lastOut;
  const status = checkedIn ? t('working') : dayDone ? t('dayDone') : t('notStarted');
  const detail = dayDone ? t('range', { start: time(firstIn.at), end: time(lastOut.at) }) : firstIn ? t('startedAt', { time: time(firstIn.at) }) : null;

  const strip = compact && (
    <div className={cn('flex min-h-14 items-center gap-3 rounded-xl border bg-surface ps-3 pe-2 py-1.5 sm:hidden', checkedIn ? 'border-success/40' : 'border-line')}>
      <Timer className={cn('size-5 shrink-0', checkedIn ? 'text-success' : 'text-brand')} aria-hidden />
      <p className="min-w-0 flex-1 truncate text-sm">
        <span className="font-semibold">{status}</span>
        {detail && <span className="text-muted tabular-nums"> · {detail}</span>}
        {queue.length > 0 && <span className="text-warning"> · {t('waiting', { count: queue.length })}</span>}
      </p>
      <Button size="sm" className="h-11 shrink-0 px-3" variant={checkedIn ? 'secondary' : 'primary'} loading={busy} onClick={tap}>
        {checkedIn ? <LogOut className="size-4" aria-hidden /> : <LogIn className="size-4" aria-hidden />}
        {checkedIn ? t('end') : t('start')}
      </Button>
    </div>
  );

  return (
    <>
    {strip}
    {compact && dialog}
    <Card className={cn('flex flex-col gap-3 p-4 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-6', checkedIn && 'border-success/40', compact && 'max-sm:hidden')}>
      {!compact && dialog}
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl',
            checkedIn ? 'bg-success-soft text-success' : 'bg-brand-soft text-brand',
          )}
        >
          <Timer className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{status}</p>
          <p className="text-[0.8125rem] text-muted tabular-nums">
            {dayDone
              ? t('range', { start: time(firstIn.at), end: time(lastOut.at) })
              : firstIn
                ? t('startedAt', { time: time(firstIn.at) })
                : t('hint')}
          </p>
          {events.some((e) => e.locationMissing) && (
            <p className="mt-1 flex items-center gap-1 text-xs text-warning">
              <MapPinOff className="size-3.5" aria-hidden />
              {t('locationMissing')}
            </p>
          )}
        </div>
      </div>
      {queue.length > 0 && (
        <div className="sm:col-span-2">
        <Alert tone="warning">
          <span className="flex items-center gap-2">
            <CloudUpload className="size-4 shrink-0" aria-hidden />
            {t('waiting', { count: queue.length })}
          </span>
        </Alert>
        </div>
      )}
      <Button
        className="h-14 w-full text-base sm:h-12 sm:w-auto sm:px-6"
        variant={checkedIn ? 'secondary' : 'primary'}
        loading={busy}
        onClick={tap}
      >
        {checkedIn ? <LogOut className="size-5" aria-hidden /> : <LogIn className="size-5" aria-hidden />}
        {checkedIn ? t('end') : t('start')}
      </Button>
    </Card>
    </>
  );
}

/** İç kontrol (gizlilik turu, 19.12.2026): kişi kendi talebine karar veremez; Onayla/Reddet yerine bu açıklama görünür. */
export function SelfApprovalNote() {
  const t = useTranslations('hr');
  return <p className="flex min-h-11 items-center text-sm text-muted">{t('selfApproval')}</p>;
}
