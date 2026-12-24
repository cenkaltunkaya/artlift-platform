'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { APPROVAL_BULK_MAX, type ApprovalBulkKind, type ApprovalBulkResult } from '@artlift/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Textarea } from '@/components/ui/field';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { cn } from '@/lib/cn';
import type { Approvals } from '@/lib/staff';
import { SelfApprovalNote } from './parts';

export type DecisionItem = { kind: ApprovalBulkKind; id: string };
const keyOf = (i: DecisionItem) => `${i.kind}:${i.id}`;
/** Reddetme uçları (tahmini çıkışın reddi yoktur; kişinin kartından düzeltilir). */
const REJECT_PATH: Partial<Record<ApprovalBulkKind, string>> = { leave: '/leave', advance: '/advances', expense: '/expenses' };
const DETAIL_PATH: Record<ApprovalBulkKind, string> = { leave: '/leave', advance: '/advances', expense: '/expenses', attendance: '' };

/** Onaylanan/reddedilen satırı listeden hemen düşürür (sunucu yenilemesini beklemeden). */
function dropFromInbox(old: Approvals | undefined, done: Set<string>): Approvals | undefined {
  if (!old) return old;
  return {
    leaves: old.leaves.filter((l) => !done.has(`leave:${l.id}`)),
    // Onaylanan avans "ödeme bekliyor" olarak kalır; sunucu yenilemesi doğru durumu getirir.
    advances: old.advances,
    expenses: old.expenses.filter((e) => !done.has(`expense:${e.id}`)),
    estimatedCheckOuts: old.estimatedCheckOuts.filter((e) => !done.has(`attendance:${e.id}`)),
  };
}

/**
 * Onaylar sayfasında satırdan Onayla / Reddet ve seçip toplu onay (19.12.2026, ofisin günlük hızı).
 * Tek satırın onayı da toplu uçla yapılır: aynı kurallar (kendi talebi atlanır, uyarılı izin "açıp karar verin").
 */
export function useDecisions() {
  const t = useTranslations('hr.approvals');
  const qc = useQueryClient();
  const router = useRouter();
  const errorText = useErrorText();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [review, setReview] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState<DecisionItem | null>(null);

  const refresh = (done: Set<string>) => {
    if (done.size) qc.setQueryData<Approvals>(['approvals'], (old) => dropFromInbox(old, done));
    void qc.invalidateQueries({ queryKey: ['approvals'] });
    for (const k of ['leave', 'advances', 'expenses', 'attendance']) void qc.invalidateQueries({ queryKey: [k] });
  };

  const approve = async (items: DecisionItem[]) => {
    if (!items.length) return;
    const keys = items.map(keyOf);
    setBusy((b) => new Set([...b, ...keys]));
    try {
      const done = new Set<string>();
      const needReview: DecisionItem[] = [];
      let own = 0;
      let failed = 0;
      let firstError: string | null = null;
      for (let i = 0; i < items.length; i += APPROVAL_BULK_MAX) {
        const r = await post<ApprovalBulkResult>('/staff/approvals/bulk', { items: items.slice(i, i + APPROVAL_BULK_MAX) });
        for (const x of r.results) {
          if (x.ok) done.add(keyOf(x));
          else if (x.code === 'SELF_APPROVAL_FORBIDDEN') own++;
          else if (x.code === 'LEAVE_NEEDS_REVIEW') needReview.push(x);
          else {
            failed++;
            firstError ??= t.has(`bulkError.${x.code}`) ? t(`bulkError.${x.code}`) : t('bulkError.other');
          }
        }
      }
      setSelected((s) => new Set([...s].filter((k) => !done.has(k) && !needReview.some((n) => keyOf(n) === k))));
      if (needReview.length) setReview((s) => new Set([...s, ...needReview.map(keyOf)]));
      if (done.size) toast.success(items.length === 1 ? t('approvedOne') : t('bulkDone', { count: done.size }));
      if (own) toast.info(t('bulkOwn', { count: own }));
      if (needReview.length === 1 && items.length === 1) {
        const id = needReview[0]!.id;
        toast.warning(t('needsReview'), { action: { label: t('openRequest'), onClick: () => router.push(`/leave/${id}`) } });
      } else if (needReview.length) toast.warning(t('bulkReview', { count: needReview.length }));
      if (failed) toast.error(failed === 1 && firstError ? firstError : t('bulkFailed', { count: failed }));
      refresh(done);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy((b) => new Set([...b].filter((k) => !keys.includes(k))));
    }
  };

  const reject = async (item: DecisionItem, note: string) => {
    const path = REJECT_PATH[item.kind];
    if (!path) return;
    setBusy((b) => new Set([...b, keyOf(item)]));
    try {
      await post(`${path}/${item.id}/reject`, { note });
      toast.success(t('rejected'));
      setRejecting(null);
      setSelected((s) => new Set([...s].filter((k) => k !== keyOf(item))));
      refresh(new Set([keyOf(item)]));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy((b) => new Set([...b].filter((k) => k !== keyOf(item))));
    }
  };

  const toggle = (item: DecisionItem, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(keyOf(item));
      else next.delete(keyOf(item));
      return next;
    });

  return {
    selected,
    isSelected: (i: DecisionItem) => selected.has(keyOf(i)),
    needsReview: (i: DecisionItem) => review.has(keyOf(i)),
    isBusy: (i: DecisionItem) => busy.has(keyOf(i)),
    anyBusy: busy.size > 0,
    toggle,
    setAll: (items: DecisionItem[], on: boolean) => setSelected(on ? new Set(items.map(keyOf)) : new Set()),
    approve,
    reject,
    rejecting,
    setRejecting,
  };
}

export type Decisions = ReturnType<typeof useDecisions>;

/** Karar verilebilen satır: seçim kutusu, kayda giden bağlantı, Reddet ve Onayla. Kendi talebinde düğme yok. */
export function DecisionRow({
  item,
  d,
  own,
  label,
  href,
  icon,
  title,
  text,
  end,
  extra,
}: {
  item: DecisionItem;
  d: Decisions;
  own: boolean;
  /** Seçim kutusunun ekran okuyucu etiketi (kişi ve talep). */
  label: string;
  href?: string;
  icon: ReactNode;
  title: ReactNode;
  text: ReactNode;
  end?: ReactNode;
  extra?: ReactNode;
}) {
  const t = useTranslations('hr.approvals');
  const review = d.needsReview(item);
  const busy = d.isBusy(item);
  const body = (
    <>
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-5">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{title}</span>
        <span className="block truncate text-[0.8125rem] text-muted">{text}</span>
      </span>
      {review ? <span className="shrink-0 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">{t('reviewBadge')}</span> : end}
    </>
  );
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap', d.isSelected(item) && 'bg-brand-soft/40')}>
      {own || review ? (
        <span aria-hidden className="size-11 shrink-0" />
      ) : (
        <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-canvas">
          <Checkbox aria-label={t('selectRow', { name: label })} checked={d.isSelected(item)} onChange={(e) => d.toggle(item, e.target.checked)} />
        </label>
      )}
      {href ? (
        <Link href={href} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg hover:bg-canvas">
          {body}
        </Link>
      ) : (
        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      <div className="flex w-full items-center gap-2 ps-14 sm:w-auto sm:shrink-0 sm:ps-0">
        {own ? (
          <SelfApprovalNote />
        ) : (
          <>
            {extra}
            {REJECT_PATH[item.kind] && (
              <Button variant="secondary" className="h-11 flex-1 sm:flex-none" disabled={busy} onClick={() => d.setRejecting(item)}>
                <X className="size-4" aria-hidden />
                {t('reject')}
              </Button>
            )}
            {review ? (
              DETAIL_PATH[item.kind] && (
                <Link href={`${DETAIL_PATH[item.kind]}/${item.id}`} className="inline-flex h-11 flex-1 items-center justify-center rounded-lg bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong sm:flex-none">
                  {t('openRequest')}
                </Link>
              )
            ) : (
              <Button className="h-11 flex-1 sm:flex-none" loading={busy} disabled={busy} onClick={() => void d.approve([item])}>
                <Check className="size-4" aria-hidden />
                {t('approve')}
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** Reddetme penceresi: gerekçe zorunlu (talep sahibine bildirimle gider). */
export function RejectDialog({ d }: { d: Decisions }) {
  const t = useTranslations('hr.approvals');
  const tc = useTranslations('common');
  const [note, setNote] = useState('');
  const item = d.rejecting;
  const close = () => {
    d.setRejecting(null);
    setNote('');
  };
  const ok = note.trim().length >= 3;
  return (
    <Dialog
      open={!!item}
      onOpenChange={(o) => !o && close()}
      title={t('rejectTitle')}
      description={t('rejectText')}
      icon={<X />}
      tone="danger"
      footer={
        <>
          <Button variant="secondary" className="h-11" onClick={close}>
            {tc('cancel')}
          </Button>
          <Button
            variant="danger"
            className="h-11"
            disabled={!ok}
            loading={!!item && d.isBusy(item)}
            onClick={() => item && void d.reject(item, note.trim()).then(() => setNote(''))}
          >
            {t('reject')}
          </Button>
        </>
      }
    >
      <Field label={t('rejectReason')} hint={t('rejectReasonHint')}>
        {(id, describedBy) => <Textarea id={id} aria-describedby={describedBy} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} required autoFocus />}
      </Field>
    </Dialog>
  );
}

/** Seçilenleri onayla çubuğu: telefonda alt çubuğun hemen üstünde durur. */
export function BulkBar({ d, items }: { d: Decisions; items: DecisionItem[] }) {
  const t = useTranslations('hr.approvals');
  const picked = items.filter((i) => d.isSelected(i));
  if (!picked.length) return null;
  return (
    <div className="sticky bottom-[calc(var(--tabbar-h,0px)+0.75rem)] z-10 flex items-center gap-3 rounded-xl border border-brand/30 bg-surface px-4 py-2.5 shadow-lg">
      <span className="min-w-0 flex-1 text-sm font-medium" aria-live="polite">
        {t('selected', { count: picked.length })}
      </span>
      <Button variant="ghost" className="h-11" onClick={() => d.setAll([], false)}>
        {t('clearSelection')}
      </Button>
      <Button className="h-11" loading={d.anyBusy} disabled={d.anyBusy} onClick={() => void d.approve(picked)}>
        <CheckCheck className="size-4" aria-hidden />
        {t('approveSelected')}
      </Button>
    </div>
  );
}
