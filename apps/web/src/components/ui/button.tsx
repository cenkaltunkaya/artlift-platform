import { forwardRef, type ButtonHTMLAttributes, type ComponentProps } from 'react';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const variants: Record<Variant, string> = {
  primary: 'btn-primary bg-brand text-on-brand hover:bg-brand-strong shadow-sm',
  secondary: 'btn-secondary bg-surface text-ink border border-line hover:bg-canvas',
  ghost: 'btn-ghost text-ink hover:bg-canvas',
  danger: 'bg-danger text-white hover:opacity-90',
};

/** Düğme görünümü (bağlantı da düğme gibi görünebilsin). */
export const buttonClass = ({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: Variant; size?: Size; className?: string } = {}) =>
  cn(
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-55',
    size === 'md' ? 'h-10 px-4 text-sm' : 'h-8 px-3 text-[13px]',
    variants[variant],
    className,
  );

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, disabled, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, className })}
      {...rest}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

/**
 * Sayfa değiştiren "düğme": düğme gibi görünen bağlantı. <a> içine <button> koymak geçersiz HTML'dir
 * (ekran okuyucu ve klavye için iki ayrı odak), bu yüzden bağlantılar için bunu kullanın.
 */
export function LinkButton({
  variant,
  size,
  className,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={buttonClass({ variant, size, className })} {...rest} />;
}
