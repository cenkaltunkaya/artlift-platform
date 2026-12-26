'use client';
import type { AppointmentStatus, DefectResponsibility, DefectStatus, En81Color, InspectionKind, InspectionStatus, LabelColor, LabelStatus } from '@artlift/shared';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LABEL_DOT } from '@/components/registry/label-badge';
import { Badge } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { type FixState, type RedLabel } from '@/lib/inspections';
import { APPOINTMENT_STATUS_TONE, DEFECT_STATUS_TONE, LABEL_STATUS_TONE } from '@/lib/status-tones';

/** Etiket/kusur rengi: renkli nokta + renk adı (renk körlüğü için ad her zaman yazılır). */
export function ColorName({ color, className }: { color: LabelColor | En81Color; className?: string }) {
  const t = useTranslations('inspections');
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full ring-1 ring-ink/10', LABEL_DOT[color])} />
      <span className={cn(color === 'NONE' && 'text-muted')}>{t(`labelColor.${color}`)}</span>
    </span>
  );
}

/** Kusur giderme süresine göre rozet tonu: geçti = kırmızı, yaklaşıyor (≤ 30 gün) ya da tarih yok = turuncu, çok var = gri. */
export const fixTone = (fixDaysLeft: number | null | undefined) =>
  fixDaysLeft === null || fixDaysLeft === undefined ? 'warning' : fixDaysLeft < 0 ? 'danger' : fixDaysLeft <= 30 ? 'warning' : 'neutral';

/**
 * Etiket durumu (Geçerli / Yaklaşıyor / Süresi geçti / Etiket yok) ve kalan/geçen gün.
 * Renk verilirse sarı/kırmızı etiket "Geçerli" gösterilmez: kırmızı/sarı rozet ve kusur giderme son tarihine kalan
 * (veya geçen) gün yazılır; etiket geçerliliği bitmişse "Süresi geçti" rozeti ayrıca görünür (mevzuat turu, 19.12.2026).
 */
export function LabelStatusBadge({
  status,
  daysLeft,
  color,
  fixDaysLeft,
}: {
  status: LabelStatus;
  daysLeft?: number | null;
  color?: LabelColor;
  fixDaysLeft?: number | null;
}) {
  const t = useTranslations('inspections');
  if (color === 'RED' || color === 'YELLOW') {
    const fix =
      fixDaysLeft === null || fixDaysLeft === undefined
        ? t('fixNoDate')
        : fixDaysLeft < 0
          ? t('fixOverdue', { days: -fixDaysLeft })
          : t('fixLeft', { days: fixDaysLeft });
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {/* Rozetin rengi etiketin rengine değil KALAN SÜREYE göre (marka-18): süresi geçti kırmızı, 30 gün ve altı
            (ya da tarih yok) turuncu, daha çok varsa gri. Etiketin rengi yalnız nokta + adıyla gösterilir. */}
        <Badge tone={fixTone(fixDaysLeft)} className="gap-1.5">
          <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full ring-1 ring-ink/10', LABEL_DOT[color])} />
          {t(`defectLabel.${color}`)} · {fix}
        </Badge>
        {status === 'EXPIRED' && <LabelStatusBadge status={status} daysLeft={daysLeft} />}
      </span>
    );
  }
  const days =
    daysLeft === null || daysLeft === undefined || status === 'NONE' || status === 'NO_DATE'
      ? ''
      : daysLeft < 0
        ? ` · ${t('daysAgo', { days: -daysLeft })}`
        : status === 'DUE_SOON'
          ? ` · ${t('daysLeft', { days: daysLeft })}`
          : '';
  return (
    <Badge tone={LABEL_STATUS_TONE[status]}>
      {t(`labelStatus.${status}`)}
      {days}
    </Badge>
  );
}

/** Revizyon teklifi / şantiye satırında kırmızı etiket süresi: "Kırmızı etiket · 12 gün kaldı". */
export function RedLabelBadge({ redLabel }: { redLabel?: RedLabel | null }) {
  if (!redLabel) return null;
  return (
    <span data-testid="red-label">
      <LabelStatusBadge status="VALID" color="RED" fixDaysLeft={redLabel.daysLeft} />
    </span>
  );
}

export function InspectionStatusBadge({ status }: { status: InspectionStatus }) {
  const t = useTranslations('inspections');
  return <Badge tone={status === 'APPROVED' ? 'success' : 'warning'}>{t(`status.${status}`)}</Badge>;
}

export function KindBadge({ kind }: { kind: InspectionKind }) {
  const t = useTranslations('inspections');
  return <Badge tone={kind === 'FOLLOW_UP' ? 'brand' : 'neutral'}>{t(`kind.${kind}`)}</Badge>;
}

export function DefectStatusBadge({ status }: { status: DefectStatus }) {
  const t = useTranslations('inspections');
  return <Badge tone={DEFECT_STATUS_TONE[status]}>{t(`defectStatus.${status}`)}</Badge>;
}

export function ResponsibilityBadge({ value }: { value: DefectResponsibility }) {
  const t = useTranslations('inspections');
  return <Badge tone={value === 'OURS' ? 'brand' : 'neutral'}>{t(`responsibility.${value}`)}</Badge>;
}

export function AppointmentStatusBadge({ status }: { status: AppointmentStatus }) {
  const t = useTranslations('inspections');
  return <Badge tone={APPOINTMENT_STATUS_TONE[status]}>{t(`appointmentStatus.${status}`)}</Badge>;
}

export function FixStateBadge({ state, deadline }: { state: FixState; deadline: string }) {
  const t = useTranslations('inspections');
  if (!state) return null;
  return (
    <Badge tone={state === 'OVERDUE' ? 'danger' : state === 'SOON' ? 'warning' : 'neutral'}>
      {t(`fixState.${state}`)} · {deadline}
    </Badge>
  );
}

/**
 * Büyük renk düğmeleri (sahada tek elle; adı her zaman yazılı). Klavyede ok tuşlarıyla değil, Tab ile gezilir;
 * seçili olan `aria-checked` ile bildirilir.
 */
export function ColorPicker<C extends LabelColor | En81Color>({
  value,
  onChange,
  options,
  label,
  big,
}: {
  value: C | null;
  onChange: (c: C) => void;
  options: readonly C[];
  label: string;
  big?: boolean;
}) {
  const t = useTranslations('inspections');
  return (
    <div role="radiogroup" aria-label={label} className={cn('grid gap-2', big ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-3 sm:grid-cols-5')}>
      {options.map((c) => {
        const on = value === c;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(c)}
            className={cn(
              'flex items-center gap-2.5 rounded-xl border-2 px-3 text-start text-base font-semibold transition-colors',
              big ? 'h-16' : 'h-12',
              on ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:border-muted/50',
            )}
          >
            <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full ring-1 ring-ink/15', big ? 'size-8' : 'size-6', LABEL_DOT[c])}>
              {on && <Check className={cn(big ? 'size-5' : 'size-4', c === 'NONE' || c === 'YELLOW' ? 'text-ink' : 'text-white')} />}
            </span>
            <span className="min-w-0 truncate">{t(`labelColor.${c as LabelColor}`)}</span>
          </button>
        );
      })}
    </div>
  );
}
