'use client';
import { useConfirm } from '@/components/confirm';
import { EMPLOYMENT_TYPES, normalizeTime, staffWorkHoursSchema, type WorkHours } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, CalendarPlus, CircleCheck, Clock, PencilLine, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { Alert, Card, CardHeader, EmptyState, FormActions, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { todayIso, useDay, useQuoteFormat } from '@/lib/quotes';
import { useCan } from '@/lib/session';
import type { HandoverSummary, LeaveBalance, LeaveRequest, OffboardingItem, StaffCard, StaffProfile } from '@/lib/staff';
import { LeaveForm } from './leave';
import { InfoRow, LeaveStatusBadge, useLeaveDays } from './parts';

/** 24 saatlik SS:DD metin alanı; tarayıcının bölge ayarına göre ÖÖ/ÖS göstermez (Ayarlar > Mesai saatleri ile aynı). */
const timeProps = { type: 'text', inputMode: 'numeric', placeholder: '09:00', maxLength: 5, dir: 'ltr', autoComplete: 'off' } as const;

/**
 * Kişiye özel mesai saati (24.12.2026, Cenk): bazı personel 08:00–17:00, bazısı 09:00–18:00 çalışır. Boş bırakılırsa
 * firmanın mesai saatleri geçerlidir. Ana sayfadaki "Günü başlat / bitir" hatırlatması bu saatlere göre 15 dk önce çıkar.
 */
export function StaffWorkHoursCard({ card, onSaved }: { card: StaffCard; onSaved: () => void }) {
  const t = useTranslations('hr.workHours');
  const tc = useTranslations('common');
  const can = useCan();
  const errorText = useErrorText();
  const editable = can('staff.manage') && !card.user.archivedAt;
  const firm = useQuery({ queryKey: ['work-hours'], queryFn: () => api<WorkHours>('/settings/work-hours') });
  const firstOpen = firm.data?.days.find((d) => d.open);
  const firmText = firstOpen ? `${firstOpen.start} – ${firstOpen.end}` : '';
  const own = card.user.workStart && card.user.workEnd ? { start: card.user.workStart, end: card.user.workEnd } : null;
  const [v, setV] = useState({ start: own?.start ?? '', end: own?.end ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (body: { start: string | null; end: string | null }) => {
    const parsed = staffWorkHoursSchema.safeParse(body);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'errors.invalid');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await put(`/staff/${card.user.id}/work-hours`, parsed.data);
      toast.success(tc('saved'));
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mt-4" data-testid="staff-work-hours">
      <CardHeader
        icon={<Clock />}
        title={t('title')}
        description={own ? t('own', { start: own.start, end: own.end }) : t('firm', { hours: firmText })}
      />
      {editable && (
        <>
          <div className="grid gap-4 px-5 pb-2 sm:grid-cols-2">
            <Field label={t('start')} hint={t('hint')}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} {...timeProps} placeholder={firstOpen?.start ?? '09:00'} value={v.start}
                  onChange={(e) => setV({ ...v, start: e.target.value })}
                  onBlur={() => v.start && setV((x) => ({ ...x, start: normalizeTime(x.start) }))} />
              )}
            </Field>
            <Field label={t('end')} error={error ?? undefined}>
              {(id, d) => (
                <Input id={id} aria-describedby={d} {...timeProps} placeholder={firstOpen?.end ?? '18:00'} value={v.end}
                  onChange={(e) => setV({ ...v, end: e.target.value })}
                  onBlur={() => v.end && setV((x) => ({ ...x, end: normalizeTime(x.end) }))} />
              )}
            </Field>
          </div>
          {/* Profil formunun sabit kaydet çubuğuyla üst üste binmesin diye sabit değil. */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
            {own && (
              <Button variant="secondary" disabled={busy} onClick={() => { setV({ start: '', end: '' }); void save({ start: null, end: null }); }}>
                {t('useFirm')}
              </Button>
            )}
            <Button loading={busy} disabled={!v.start || !v.end} onClick={() => void save({ start: v.start, end: v.end })}>
              {tc('save')}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

/** Genel bilgiler. Hassas alanlar (doğum tarihi, acil durum kişisi) yalnızca staff.sensitive ile görünür ve yazılır. */
export function ProfileTab({ card, onSaved }: { card: StaffCard; onSaved: () => void }) {
  const t = useTranslations('hr.profile');
  const te = useTranslations('hr.profile.employment');
  const tc = useTranslations('common');
  const can = useCan();
  const day = useDay();
  const errorText = useErrorText();
  const editable = can('staff.manage');
  const sensitive = can('staff.sensitive');
  const p = card.profile;
  const [v, setV] = useState({
    hireDate: p?.hireDate ?? '',
    seniorityStart: p?.seniorityStart ?? '',
    jobTitle: p?.jobTitle ?? '',
    employmentType: p?.employmentType ?? 'FULL_TIME',
    extraLeaveDays: p?.extraLeaveDays ?? '0.0',
    birthDate: p?.birthDate ?? '',
    emergencyName: p?.emergencyName ?? '',
    emergencyPhone: p?.emergencyPhone ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV({ ...v, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      await put<StaffProfile>(`/staff/${card.user.id}/profile`, {
        hireDate: v.hireDate,
        seniorityStart: v.seniorityStart || null,
        jobTitle: v.jobTitle,
        employmentType: v.employmentType,
        extraLeaveDays: v.extraLeaveDays || '0',
        ...(sensitive
          ? {
              birthDate: v.birthDate || null,
              emergencyName: v.emergencyName || null,
              emergencyPhone: v.emergencyPhone || null,
            }
          : {}),
        version: p?.version,
      });
      toast.success(tc('saved'));
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!editable)
    return (
      <Card className="divide-y divide-line px-4">
        {!p && <p className="py-3 text-sm text-muted">{t('missing')}</p>}
        {p && (
          <>
            <InfoRow label={t('hireDate')}>{day(p.hireDate)}</InfoRow>
            <InfoRow label={t('seniorityStart')}>{day(p.seniorityStart)}</InfoRow>
            <InfoRow label={t('jobTitle')}>{p.jobTitle || '—'}</InfoRow>
            <InfoRow label={t('employmentType')}>{te(p.employmentType)}</InfoRow>
            {'birthDate' in p && <InfoRow label={t('birthDate')}>{day(p.birthDate)}</InfoRow>}
            {'emergencyName' in p && (
              <InfoRow label={t('emergency')}>
                {[p.emergencyName, p.emergencyPhone ? formatPhone(p.emergencyPhone) : '']
                  .filter(Boolean)
                  .join(' · ') || '—'}
              </InfoRow>
            )}
          </>
        )}
        <InfoRow label={t('phone')}>{formatPhone(card.user.phone)}</InfoRow>
      </Card>
    );

  return (
    <Card>
      {!p && (
        <div className="px-5 pt-4">
          <Alert tone="warning">{t('missing')}</Alert>
        </div>
      )}
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field label={t('hireDate')} hint={t('hireDateHint')}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} type="date" value={v.hireDate} onChange={set('hireDate')} />
          )}
        </Field>
        <Field label={t('seniorityStart')} hint={t('seniorityHint')}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              type="date"
              value={v.seniorityStart}
              onChange={set('seniorityStart')}
            />
          )}
        </Field>
        <Field label={t('jobTitle')}>
          {(id) => <Input id={id} value={v.jobTitle} onChange={set('jobTitle')} />}
        </Field>
        <Field label={t('employmentType')}>
          {(id) => (
            <Select id={id} value={v.employmentType} onChange={set('employmentType')}>
              {EMPLOYMENT_TYPES.map((k) => (
                <option key={k} value={k}>
                  {te(k)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('extraLeaveDays')} hint={t('extraHint')}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              inputMode="decimal"
              value={v.extraLeaveDays}
              onChange={set('extraLeaveDays')}
            />
          )}
        </Field>
        {sensitive && (
          <>
            <Field label={t('birthDate')} hint={t('birthHint')}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  type="date"
                  value={v.birthDate}
                  onChange={set('birthDate')}
                />
              )}
            </Field>
            <Field label={t('emergencyName')}>
              {(id) => <Input id={id} value={v.emergencyName} onChange={set('emergencyName')} />}
            </Field>
            <Field label={t('emergencyPhone')}>
              {(id) => <Input id={id} type="tel" value={v.emergencyPhone} onChange={set('emergencyPhone')} />}
            </Field>
          </>
        )}
      </div>
      <p className="px-5 pb-4 text-xs text-muted">{t('privacy')}</p>
      <FormActions>
        <Button loading={busy} disabled={!v.hireDate} onClick={save}>
          {tc('save')}
        </Button>
      </FormActions>
    </Card>
  );
}

/** İzin sekmesi: bakiye hareketleri, açılış/düzeltme, personel adına izin girişi, talepler. */
export function LeaveTab({ userId }: { userId: string }) {
  const t = useTranslations('hr.leave');
  const ld = useLeaveDays();
  const tk = useTranslations('hr.leave.ledgerKind');
  const tt = useTranslations('staff.leaveType');
  const tc = useTranslations('common');
  const can = useCan();
  const day = useDay();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [entry, setEntry] = useState<'OPENING' | 'ADJUSTMENT' | null>(null);
  const [onBehalf, setOnBehalf] = useState(false);
  const [days, setDays] = useState('');
  const [date, setDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const balance = useQuery({
    queryKey: ['leave', 'balance', userId],
    queryFn: () => api<LeaveBalance>(`/leave/balance/${userId}`),
  });
  const list = useQuery({
    queryKey: ['leave', 'user', userId],
    queryFn: () => api<LeaveRequest[]>(`/leave?userId=${userId}&limit=100`),
  });
  const hasOpening = balance.data?.entries.some((e) => e.kind === 'OPENING');
  const saveEntry = async () => {
    setBusy(true);
    try {
      await post(`/leave/ledger/${userId}`, {
        kind: entry,
        days: days.replace(',', '.'),
        effectiveOn: date,
        reason,
      });
      toast.success(tc('saved'));
      setEntry(null);
      void qc.invalidateQueries({ queryKey: ['leave'] });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader
          title={t('balanceTitle', { days: balance.data ? ld(balance.data.balance) : '…' })}
          description={
            balance.data && Number(balance.data.pendingDays) > 0
              ? t('pendingNote', { days: ld(balance.data.pendingDays) })
              : t('ledgerHint')
          }
          actions={
            <>
              {can('staff.manage') && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEntry(hasOpening ? 'ADJUSTMENT' : 'OPENING');
                    setDays('');
                    setReason('');
                  }}
                >
                  <PencilLine className="size-4" aria-hidden />
                  {hasOpening ? t('adjust') : t('opening')}
                </Button>
              )}
              {(can('leave.read') || can('leave.approve')) && (
                <Button size="sm" onClick={() => setOnBehalf(true)}>
                  <CalendarPlus className="size-4" aria-hidden />
                  {t('onBehalf')}
                </Button>
              )}
            </>
          }
        />
        {balance.data && balance.data.entries.length > 0 ? (
          <ul className="divide-y divide-line">
            {[...balance.data.entries].reverse().map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="w-28 shrink-0 text-muted">{day(e.effectiveOn)}</span>
                <span className="min-w-0 flex-1">
                  {tk(e.kind)}
                  {e.reason && e.kind !== 'ACCRUAL' ? <span className="text-muted"> · {e.reason}</span> : ''}
                </span>
                <span
                  className={`font-semibold tabular-nums ${e.days.startsWith('-') ? 'text-danger' : 'text-success'}`}
                >
                  {ld(e.days)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted">{t('noLedger')}</p>
        )}
      </Card>
      <Card>
        <CardHeader title={t('requests')} />
        {!list.data?.length ? (
          <EmptyState title={t('emptyMine')} />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((l) => (
              <li key={l.id}>
                <Link href={`/leave/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {day(l.startDate)} – {day(l.endDate)}
                    </span>
                    <span className="block text-[0.8125rem] text-muted">
                      {tt(l.type)} · {t('daysCount', { days: ld(l.days) })} ·{' '}
                      <span className="font-mono">{l.number}</span>
                    </span>
                  </span>
                  <LeaveStatusBadge status={l.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog
        open={!!entry}
        onOpenChange={(o) => !o && setEntry(null)}
        title={entry === 'OPENING' ? t('opening') : t('adjust')}
        description={entry === 'OPENING' ? t('openingHint') : t('adjustHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEntry(null)}>
              {tc('cancel')}
            </Button>
            <Button
              loading={busy}
              disabled={!days || (entry === 'ADJUSTMENT' && reason.trim().length < 3)}
              onClick={saveEntry}
            >
              {tc('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('ledgerDays')}>
            {(id) => (
              <Input id={id} inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} />
            )}
          </Field>
          <Field label={t('ledgerDate')}>
            {(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
          <Field label={entry === 'ADJUSTMENT' ? t('reasonRequired') : t('note')}>
            {(id) => <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
      </Dialog>
      <Dialog open={onBehalf} onOpenChange={setOnBehalf} title={t('onBehalf')} size="md">
        <LeaveForm
          userId={userId}
          onDone={() => {
            setOnBehalf(false);
            void qc.invalidateQueries({ queryKey: ['leave'] });
          }}
        />
      </Dialog>
    </div>
  );
}

/**
 * İşten ayrılış kontrol listesi: engel değil uyarıdır. Arşive alan gerekçe yazar; liste ve gerekçe işlem geçmişine yazılır.
 */
export function OffboardingTab({ userId, archived }: { userId: string; archived: boolean }) {
  const t = useTranslations('hr.offboarding');
  const ld = useLeaveDays();
  const tk = useTranslations('staff.offboarding');
  const { confirm, dialog: confirmDialog } = useConfirm();
  const can = useCan();
  const f = useQuoteFormat();
  const day = useDay();
  const router = useRouter();
  const errorText = useErrorText();
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  // Denetim 24.12.2026: açık arıza / iş emri / asansör sorumluluğu / nöbeti devralacak kişi (boş: havuza / sahipsiz).
  const [successorId, setSuccessorId] = useState('');
  const q = useQuery({
    queryKey: ['staff', 'offboarding', userId],
    queryFn: () =>
      api<{ items: OffboardingItem[]; successors?: { id: string; firstName: string; lastName: string }[] }>(`/staff/${userId}/offboarding`),
  });
  if (!q.data) return <Skeleton className="h-40" />;
  const hasWork = q.data.items.some((i) => ['OPEN_FAULTS', 'OPEN_WORK_ORDERS', 'ELEVATOR_RESPONSIBILITY', 'FUTURE_ON_CALL'].includes(i.key));
  const detail = (i: OffboardingItem) => {
    switch (i.key) {
      case 'OPEN_ASSETS':
        return i.items.map((a) => (
          <Link
            key={a.assignmentId}
            href={`/asset-assignments/${a.assignmentId}`}
            className="block text-brand hover:underline"
          >
            {a.number} · {a.asset}
          </Link>
        ));
      case 'ADVANCE_DEBT':
      case 'OWED_TO_STAFF':
      case 'STAFF_CASH':
        return f.money(i.amount);
      case 'PENDING_EXPENSES':
        return t('countItems', { count: i.count });
      case 'VEHICLE_STOCK':
        return i.depots.map((d) => (
          <Link key={d.id} href={`/stock/depots/${d.id}`} className="block text-brand hover:underline">
            {t('depotLines', { name: d.name, count: d.lines })}
          </Link>
        ));
      case 'OPEN_FAULTS':
      case 'OPEN_WORK_ORDERS':
        return (
          <>
            {i.items.map((r) => (
              <Link
                key={r.id}
                href={i.key === 'OPEN_FAULTS' ? `/faults/${r.id}` : `/work-orders/${r.id}`}
                className="block text-brand hover:underline"
              >
                {r.number}
              </Link>
            ))}
            {i.count > i.items.length && <span className="block text-muted">{t('moreItems', { count: i.count - i.items.length })}</span>}
          </>
        );
      case 'ELEVATOR_RESPONSIBILITY':
        return t('elevatorCount', { count: i.count });
      case 'FUTURE_ON_CALL':
        return i.weeks.map((w) => day(w)).join(', ');
      case 'REMAINING_LEAVE':
        return t('leaveDays', { days: ld(i.days) });
    }
  };
  const archive = async () => {
    setBusy(true);
    try {
      const res = await post<{ handover?: HandoverSummary }>(`/staff/${userId}/archive`, { reason, terminatedOn: date, successorId: successorId || null });
      toast.success(t('archived'));
      const h = res?.handover;
      if (h && h.faults + h.workOrders + h.elevators + h.onCallWeeks > 0) {
        const counts = { faults: h.faults, workOrders: h.workOrders, elevators: h.elevators, onCallWeeks: h.onCallWeeks };
        if (h.successorId) toast.success(t('handoverDone', counts));
        else toast.warning(t('handoverUnowned', counts));
      }
      router.push('/staff');
    } catch (e) {
      toast.error(e instanceof ApiError ? errorText(e) : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader icon={<ShieldAlert />} title={t('title')} description={t('hint')} />
        {!q.data.items.length ? (
          <p className="flex items-center gap-2 px-5 py-4 text-sm text-success">
            <CircleCheck className="size-4" aria-hidden />
            {t('clear')}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {q.data.items.map((i) => (
              <li key={i.key} className="flex items-start gap-3 px-5 py-3 text-sm">
                <TriangleAlert
                  className={`mt-0.5 size-4 shrink-0 ${i.key === 'REMAINING_LEAVE' ? 'text-muted' : 'text-warning'}`}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 font-medium">{tk(i.key)}</span>
                <span className="text-end">{detail(i)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {can('staff.manage') && can('user.archive') && !archived && (
        <Card className="flex flex-col gap-3 p-5">
          <Field label={t('terminatedOn')}>
            {(id) => (
              <Input
                id={id}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="max-w-48"
              />
            )}
          </Field>
          {hasWork && (q.data.successors?.length ?? 0) > 0 && (
            <Field label={t('successor')} hint={t('successorHint')}>
              {(id, d) => (
                <Select id={id} aria-describedby={d} value={successorId} onChange={(e) => setSuccessorId(e.target.value)} className="max-w-80">
                  <option value="">{t('successorNone')}</option>
                  {q.data.successors!.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.firstName} {u.lastName}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <Field label={t('reason')} hint={t('reasonHint')}>
            {(id, d) => (
              <Textarea
                id={id}
                aria-describedby={d}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div>
            <Button
              variant="dangerOutline"
              loading={busy}
              disabled={reason.trim().length < 3}
              onClick={() => confirm({ title: t('confirmTitle'), description: t('confirmText'), confirmLabel: t('archive'), danger: true, run: archive })}
            >
              <Archive className="size-4" aria-hidden />
              {t('archive')}
            </Button>
          </div>
          {confirmDialog}
        </Card>
      )}
    </div>
  );
}
