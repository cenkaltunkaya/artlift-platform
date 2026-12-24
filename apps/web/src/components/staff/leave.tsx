'use client';
import { LEAVE_TYPES, type LeaveType, type StaffSettings } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarX, Check, Scissors, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { submitAction } from '@/lib/field-actions';
import { offlineToast, useOffline } from '@/lib/offline';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { todayIso, useDay } from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import { newClientId, type LeaveEvaluation, type LeaveRequest } from '@/lib/staff';
import type { StaffRef } from '@/lib/types';
import { SelfApprovalNote, useLeaveDays } from './parts';

export function useStaffSettings() {
  return useQuery({
    queryKey: ['staff-settings'],
    queryFn: () => api<StaffSettings>('/settings/staff'),
    staleTime: 5 * 60_000,
  });
}

/** Önizleme uyarıları (bakiye eksiye düşer, nöbet çakışması, aynı gün izin sınırı). */
export function LeaveWarnings({ ev }: { ev: LeaveEvaluation }) {
  const t = useTranslations('staff.warning');
  const day = useDay();
  if (!ev.warnings.length) return null;
  return (
    <Alert tone="warning">
      <ul className="flex flex-col gap-1">
        {ev.warnings.map((w) => (
          <li key={w}>
            {t.has(w) ? t(w) : w}
            {w === 'ONCALL_CONFLICT' &&
              ev.onCallWeeks.length > 0 &&
              ` (${ev.onCallWeeks.map((x) => day(x)).join(', ')})`}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

/**
 * İzin talebi formu. Sistem düşülecek iş gününü ve kalan bakiyeyi anında gösterir; bakiye yetmese de gönderilebilir
 * (önden izin). `userId` verilirse ofis personel adına girer.
 */
export function LeaveForm({ userId, onDone, onQueued }: { userId?: string; onDone: (l: LeaveRequest) => void; /** Çekim yoktu: talep telefonda bekliyor (yalnız kişinin kendi talebi). */ onQueued?: () => void }) {
  const to = useTranslations('offline');
  const offline = useOffline();
  const t = useTranslations('hr.leave');
  const ld = useLeaveDays();
  const tt = useTranslations('staff.leaveType');
  const ts = useTranslations('hr.excuseSubtype');
  const errorText = useErrorText();
  const settings = useStaffSettings();
  const [type, setType] = useState<LeaveType>('ANNUAL');
  const [subtype, setSubtype] = useState('');
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState(todayIso());
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [note, setNote] = useState('');
  const [clientId] = useState(newClientId);
  const [ev, setEv] = useState<LeaveEvaluation | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = start && end && end >= start;

  useEffect(() => {
    if (!valid) return setEv(null);
    const h = setTimeout(() => {
      post<LeaveEvaluation>('/leave/preview', {
        userId,
        type,
        startDate: start,
        endDate: end,
        startHalf,
        endHalf,
      })
        .then(setEv)
        .catch(() => setEv(null));
    }, 250);
    return () => clearTimeout(h);
  }, [userId, type, start, end, startHalf, endHalf, valid]);

  const submit = async () => {
    setBusy(true);
    try {
      const body = { userId, type, subtype, startDate: start, endDate: end, startHalf, endHalf, note };
      // Kişinin kendi talebi çekim yoksa telefonda bekler (aynı tekil kimlikle bir kez yazılır); ofis işlemi çekim ister.
      if (!onQueued) {
        const r = await post<LeaveRequest>('/leave', { ...body, clientId });
        toast.success(t('sent', { number: r.number }));
        return onDone(r);
      }
      const res = await submitAction<LeaveRequest>({ clientId, kind: 'leave', path: '/leave', body, label: `${tt(type)} · ${start} – ${end}` });
      if (res.queued) {
        offlineToast(to('queued'));
        return onQueued();
      }
      toast.success(t('sent', { number: res.result.number }));
      onDone(res.result);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const subtypes = settings.data?.leave.excuseSubtypes ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('type')}>
        {(id) => (
          <Select
            id={id}
            value={type}
            onChange={(e) => setType(e.target.value as LeaveType)}
            className="h-12"
          >
            {LEAVE_TYPES.map((k) => (
              <option key={k} value={k}>
                {tt(k)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {type === 'EXCUSE' && subtypes.length > 0 && (
        <Field label={t('subtype')}>
          {(id) => (
            <Select id={id} value={subtype} onChange={(e) => setSubtype(e.target.value)} className="h-12">
              <option value="">—</option>
              {subtypes.map((s) => (
                <option key={s} value={s}>
                  {ts.has(s) ? ts(s) : s}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {type === 'SICK' && <p className="text-[0.8125rem] text-muted">{t('sickHint')}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('start')}>
          {(id) => (
            <Input
              id={id}
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (e.target.value > end) setEnd(e.target.value);
              }}
              className="h-12"
            />
          )}
        </Field>
        <Field label={t('end')}>
          {(id) => (
            <Input
              id={id}
              type="date"
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
              className="h-12"
            />
          )}
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <Checkbox
          label={t('startHalf')}
          checked={startHalf}
          onChange={(e) => setStartHalf(e.target.checked)}
        />
        {end !== start && (
          <Checkbox label={t('endHalf')} checked={endHalf} onChange={(e) => setEndHalf(e.target.checked)} />
        )}
      </div>
      <Field label={t('note')}>
        {(id) => (
          <Textarea id={id} rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        )}
      </Field>
      {ev && (
        <div
          className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas p-3 text-sm"
          aria-live="polite"
        >
          <span className="text-muted">{t('days')}</span>
          <span className="text-end font-semibold tabular-nums" data-testid="leave-days">
            {ld(ev.days)}
          </span>
          {type === 'ANNUAL' && (
            <>
              <span className="text-muted">{t('balanceNow')}</span>
              <span className="text-end tabular-nums">{ld(ev.balance)}</span>
              <span className="text-muted">{t('remainingAfter')}</span>
              <span
                className={`text-end font-semibold tabular-nums ${ev.remainingAfter.startsWith('-') ? 'text-danger' : ''}`}
              >
                {ld(ev.remainingAfter)}
              </span>
            </>
          )}
        </div>
      )}
      {ev && <LeaveWarnings ev={ev} />}
      {!ev && offline && valid && <Alert tone="warning">{to('leaveNoPreview')}</Alert>}
      <Button
        size="lg" className="w-full"
        loading={busy}
        disabled={!valid || (ev !== null && ev.days === '0.0')}
        onClick={submit}
      >
        <CalendarCheck className="size-5" aria-hidden />
        {t('submit')}
      </Button>
    </div>
  );
}

/**
 * İzin talebinin işlemleri: onay (nöbet çakışmasında her hafta için devir veya "nöbetsiz kalsın" zorunlu), ret, iptal, kısaltma.
 * Yalnızca yetkiye uygun düğmeler görünür; asıl denetim sunucudadır.
 */
export function LeaveActions({ leave, onChanged }: { leave: LeaveRequest; onChanged: () => void }) {
  const t = useTranslations('hr.leave');
  const ld = useLeaveDays();
  const tc = useTranslations('common');
  const can = useCan();
  const me = useMe();
  const day = useDay();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'approve' | 'reject' | 'cancel' | 'shorten' | null>(null);
  const [note, setNote] = useState('');
  const [weeks, setWeeks] = useState<Record<string, string>>({});
  const [needWeeks, setNeedWeeks] = useState<string[]>(leave.evaluation?.onCallWeeks ?? []);
  const [endDate, setEndDate] = useState(leave.endDate);
  const [busy, setBusy] = useState(false);
  const approver = can('leave.approve');
  const staff = useQuery({
    queryKey: ['on-call', 'staff'],
    queryFn: () => api<(StaffRef & { onLeave: boolean })[]>('/on-call/staff'),
    enabled: approver && mode === 'approve',
    staleTime: 60_000,
  });

  const own = leave.user?.id === me.user.id || leave.requestedBy?.id === me.user.id;
  // İç kontrol: kişi kendi talebini onaylayamaz/reddedemez (sunucu da engeller); başka bir yetkili karar verir.
  const mine = leave.user?.id === me.user.id;
  const pending = leave.status === 'REQUESTED';
  const started = leave.startDate <= todayIso();

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      setMode(null);
      setNote('');
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'LEAVE_ONCALL_DECISION_REQUIRED') {
        setNeedWeeks((e.body.meta?.weeks as string[]) ?? []);
      }
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const approve = () =>
    run(
      () =>
        post(`/leave/${leave.id}/approve`, {
          note,
          onCall: needWeeks.map((w) => ({ weekStart: w, userId: weeks[w] === 'EMPTY' ? null : weeks[w] })),
        }),
      t('approved'),
    );
  const missing = needWeeks.some((w) => !weeks[w]);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {approver && pending && mine && <SelfApprovalNote />}
        {approver && pending && !mine && (
          <>
            <Button size="touch" className="flex-1 sm:flex-none" onClick={() => setMode('approve')}>
              <Check className="size-4" aria-hidden />
              {t('approve')}
            </Button>
            <Button
              size="touch" className="flex-1 sm:flex-none"
              variant="secondary"
              onClick={() => setMode('reject')}
            >
              <X className="size-4" aria-hidden />
              {t('reject')}
            </Button>
          </>
        )}
        {pending && own && (!approver || mine) && (
          <Button variant="secondary" onClick={() => setMode('cancel')}>
            <CalendarX className="size-4" aria-hidden />
            {t('withdraw')}
          </Button>
        )}
        {approver && !mine && leave.status === 'APPROVED' && !started && (
          <Button variant="secondary" onClick={() => setMode('cancel')}>
            <CalendarX className="size-4" aria-hidden />
            {t('cancel')}
          </Button>
        )}
        {approver && !mine && leave.status === 'APPROVED' && started && leave.endDate > todayIso() && (
          <Button variant="secondary" onClick={() => setMode('shorten')}>
            <Scissors className="size-4" aria-hidden />
            {t('shorten')}
          </Button>
        )}
      </div>

      <Dialog
        open={mode === 'approve'}
        onOpenChange={(o) => !o && setMode(null)}
        icon={<Check />}
        title={t('approveTitle', { number: leave.number })}
        description={
          leave.user
            ? `${fullName(leave.user)} · ${day(leave.startDate)} – ${day(leave.endDate)} · ${t('daysCount', { days: ld(leave.days) })}`
            : undefined
        }
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button loading={busy} disabled={missing} onClick={approve}>
              {t('approve')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {leave.evaluation && <LeaveWarnings ev={leave.evaluation} />}
          {needWeeks.length > 0 && (
            <fieldset className="flex flex-col gap-3 rounded-lg border border-warning/40 p-3">
              <legend className="px-1 text-sm font-semibold">{t('onCallTitle')}</legend>
              <p className="text-[0.8125rem] text-muted">{t('onCallHint')}</p>
              {needWeeks.map((w) => (
                <Field key={w} label={t('onCallWeek', { week: day(w) })}>
                  {(id) => (
                    <Select
                      id={id}
                      value={weeks[w] ?? ''}
                      onChange={(e) => setWeeks({ ...weeks, [w]: e.target.value })}
                    >
                      <option value="">{t('onCallChoose')}</option>
                      {staff.data
                        ?.filter((s) => s.id !== leave.user?.id)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {fullName(s)}
                            {s.onLeave ? ` (${t('onLeaveShort')})` : ''}
                          </option>
                        ))}
                      <option value="EMPTY">{t('onCallEmpty')}</option>
                    </Select>
                  )}
                </Field>
              ))}
            </fieldset>
          )}
          <Field label={t('decisionNote')}>
            {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </div>
      </Dialog>

      <Dialog
        open={mode === 'reject' || mode === 'cancel'}
        onOpenChange={(o) => !o && setMode(null)}
        icon={<X />}
        tone="danger"
        title={mode === 'reject' ? t('reject') : pending ? t('withdraw') : t('cancel')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={mode === 'cancel' && !pending && note.trim().length < 3}
              onClick={() =>
                mode === 'reject'
                  ? run(() => post(`/leave/${leave.id}/reject`, { note }), t('rejected'))
                  : run(() => post(`/leave/${leave.id}/cancel`, { reason: note }), t('cancelled'))
              }
            >
              {mode === 'reject' ? t('reject') : t('confirmCancel')}
            </Button>
          </>
        }
      >
        <Field label={mode === 'cancel' && !pending ? t('reasonRequired') : t('decisionNote')}>
          {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </Dialog>

      <Dialog
        open={mode === 'shorten'}
        onOpenChange={(o) => !o && setMode(null)}
        icon={<Scissors />}
        title={t('shorten')}
        description={t('shortenHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              {tc('cancel')}
            </Button>
            <Button
              loading={busy}
              disabled={note.trim().length < 3}
              onClick={() =>
                run(() => post(`/leave/${leave.id}/shorten`, { endDate, reason: note }), t('shortened'))
              }
            >
              {t('shorten')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('newEnd')}>
            {(id) => (
              <Input
                id={id}
                type="date"
                min={leave.startDate}
                max={leave.endDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            )}
          </Field>
          <Field label={t('reasonRequired')}>
            {(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
    </>
  );
}
