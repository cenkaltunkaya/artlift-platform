'use client';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Aç/kapa satırı: tüm satır dokunulabilir (telefonda tek elle kolay), ekran okuyucuda "anahtar" olarak okunur.
 * `locked` iken kapatılamaz (ör. acil arıza bildirimi) ve kilit metni gösterilir.
 */
export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  busy,
  badge,
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
  /** Etiketin yanında küçük işaret (ör. "Kapatılamaz"). */
  badge?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className="flex min-h-14 w-full items-center gap-4 rounded-lg border border-line px-4 py-2.5 text-start transition-colors hover:border-brand/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand/25 disabled:cursor-not-allowed disabled:hover:border-line"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {label}
          {badge}
        </span>
        {description && <span className="mt-0.5 block text-sm text-muted">{description}</span>}
      </span>
      <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-line', (disabled || busy) && 'opacity-60')} aria-hidden>
        <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[inset-inline-start]', checked ? 'start-5.5' : 'start-0.5')} />
      </span>
    </button>
  );
}

/** Tek başına küçük anahtar (satırın başka düğmeleri olduğunda; ör. Ayarlar > Hızlı menü). `label` ekran okuyucu adıdır. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex size-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand/25 disabled:opacity-60"
    >
      <span className={cn('relative h-6 w-11 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-line')} aria-hidden>
        <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-[inset-inline-start]', checked ? 'start-5.5' : 'start-0.5')} />
      </span>
    </button>
  );
}
