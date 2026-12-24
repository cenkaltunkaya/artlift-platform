'use client';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

const control =
  'w-full rounded-lg border border-line bg-surface px-3 text-[15px] text-ink placeholder:text-muted/70 transition-colors hover:border-muted/50 focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand/15 disabled:bg-canvas disabled:text-muted aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/15';

type FieldProps = {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: (id: string, describedBy?: string) => ReactNode;
  className?: string;
  /** Zorunlu alan işareti (etiketin yanında kırmızı yıldız; ekran okuyucuya "zorunlu" okunur). */
  required?: boolean;
};

/** Etiket + kontrol + hata/ipucu. Hata metni bir çeviri anahtarıdır (errors.*). */
export function Field({ label, error, hint, children, className, required }: FieldProps) {
  const id = useId();
  const t = useTranslations();
  const msgId = `${id}-msg`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {required && (
          <>
            <span aria-hidden className="ms-0.5 text-danger">
              *
            </span>
            <span className="sr-only"> ({t('common.requiredMark')})</span>
          </>
        )}
      </label>
      {children(id, error || hint ? msgId : undefined)}
      {error ? (
        <p id={msgId} className="text-[13px] text-danger" role="alert">
          {t.has(error) ? t(error) : t('errors.invalid')}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cn(control, 'h-10', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...rest },
  ref,
) {
  return <select ref={ref} className={cn(control, 'h-10 pe-8', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(control, 'min-h-20 py-2', className)} {...rest} />;
});

export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode }>(
  function Checkbox({ className, label, ...rest }, ref) {
    const box = (
      <input
        ref={ref}
        type="checkbox"
        className={cn('size-4.5 shrink-0 cursor-pointer rounded border-line accent-(--color-brand) disabled:cursor-not-allowed', className)}
        {...rest}
      />
    );
    if (!label) return box;
    return (
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm select-none">
        {box}
        <span>{label}</span>
      </label>
    );
  },
);
