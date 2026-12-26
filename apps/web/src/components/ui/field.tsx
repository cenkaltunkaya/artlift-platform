'use client';
import { X } from 'lucide-react';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/cn';

const control =
  'w-full rounded-lg border border-line bg-surface px-3 text-base text-ink placeholder:text-muted/70 transition-colors hover:border-muted/50 focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand/15 disabled:bg-canvas disabled:text-muted aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/15';

type FieldProps = {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  children: (id: string, describedBy?: string) => ReactNode;
  className?: string;
  /** Zorunlu alan işareti (etiketin yanında kırmızı yıldız, CSS ile: etiket metni ve erişilebilir ad değişmez; kontrolde `aria-required` kullanın). */
  required?: boolean;
};

/** Etiket + kontrol + hata/ipucu. Hata metni bir çeviri anahtarıdır (errors.*). */
export function Field({ label, error, hint, children, className, required }: FieldProps) {
  const id = useId();
  const t = useTranslations();
  const msgId = `${id}-msg`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} title={required ? t('common.requiredMark') : undefined} className={cn('text-sm font-medium text-ink', required && "after:ms-0.5 after:text-danger after:content-['*']")}>
        {label}
      </label>
      {children(id, error || hint ? msgId : undefined)}
      {error ? (
        <p id={msgId} className="text-sm text-danger" role="alert">
          {t.has(error) ? t(error) : t('errors.invalid')}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-note text-muted">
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
  if (rest.type === 'search') return <SearchInput ref={ref} className={className} {...rest} />;
  return <input ref={ref} className={cn(control, 'h-10', className)} {...rest} />;
});

/**
 * Arama kutusu (`<Input type="search">`): yazı varken sağda, dokununca hepsini silen çarpı çıkar (Cenk 26.12.2026: "tek
 * tek silmek zorunda kalıyorum"). Kutuyu saran öğe `relative` olmalı (büyüteç simgesi de ona göre yerleşir). Çarpı,
 * kutu boşken CSS ile gizlenir; bu yüzden `placeholder` her zaman verilir.
 */
const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function SearchInput({ className, placeholder, ...rest }, ref) {
  const t = useTranslations('common');
  const clear = (input: HTMLInputElement) => {
    // React'in değeri izlemesi için tarayıcının kendi yazma yolu kullanılır: sayfanın onChange'i olağan çalışır.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };
  return (
    <>
      <input ref={ref} placeholder={placeholder || ' '} className={cn(control, 'peer h-10 not-placeholder-shown:pe-11', className)} {...rest} />
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('clearInput')}
        title={t('clearInput')}
        data-testid="clear-search"
        disabled={rest.disabled}
        // Kutudan çıkılmış sayılmasın: klavye açık, açılan liste yerinde kalır.
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => clear(e.currentTarget.previousElementSibling as HTMLInputElement)}
        className="absolute inset-y-0 end-0 flex w-11 items-center justify-center rounded-lg text-muted peer-placeholder-shown:hidden hover:text-ink"
      >
        <X className="size-5" aria-hidden />
      </button>
    </>
  );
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
    // Etiketsiz kutu (liste satırı seçimi): dokunmatikte görünüm aynı kalır, dokunma alanı 42 px'e büyür (denetim
    // 24.12.2026, ekran-telefon-14: 18 px kutuya basarken yanlış satır açılıyordu).
    if (!label) return <label className="relative z-10 inline-flex shrink-0 cursor-pointer items-center justify-center pointer-coarse:-m-3 pointer-coarse:p-3">{box}</label>;
    return (
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm select-none">
        {box}
        <span>{label}</span>
      </label>
    );
  },
);
