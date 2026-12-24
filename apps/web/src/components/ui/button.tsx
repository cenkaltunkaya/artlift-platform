import { Children, forwardRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/cn';

/**
 * danger: dolu kırmızı (onay penceresindeki son düğme). dangerOutline: sayfadaki geri dönülmez işlemin düğmesi
 * (Arşivle, Pasife al, İptal et, Feshet): kırmızı yazı + çerçeve; asıl işlemle yarışmasın diye dolu değil (Ar-Ge tur 7).
 */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline';
/**
 * Üç sabit boy (denetim 24.12.2026, marka-08): `sm` 36 px (satır içi, tablo), `md` 40 px (sayfadaki işlemler; dokunmatik
 * ekranda 44 px'e tamamlanır), `lg` 48 px (form sonundaki Kaydet/Gönder, sahadaki büyük işlem). Sayfalarda `h-*` ile
 * elle boy verilmez. Asıl (dolu) düğme yanındaki ikincil düğmeden küçük olmaz.
 * `touch`: telefonda `lg` (48 px), geniş ekranda `md` (40 px) yüksekliği; sahada da ofiste de açılan ekranların düğmesi.
 */
type Size = 'sm' | 'md' | 'lg' | 'touch';
const sizes: Record<Size, string> = { sm: 'h-9 px-3 text-[0.8125rem]', md: 'h-10 px-4 text-sm', lg: 'h-12 px-5 text-base', touch: 'h-12 px-4 text-sm sm:h-10' };

const variants: Record<Variant, string> = {
  primary: 'btn-primary bg-brand text-on-brand hover:bg-brand-strong shadow-sm',
  secondary: 'btn-secondary bg-surface text-ink border border-line hover:bg-canvas',
  ghost: 'btn-ghost text-ink hover:bg-canvas',
  danger: 'bg-danger text-white hover:opacity-90',
  dangerOutline: 'bg-surface text-danger border border-danger/40 hover:bg-danger-soft',
};

/** Düğme görünümü (bağlantı da düğme gibi görünebilsin). */
export const buttonClass = ({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: Variant; size?: Size; className?: string } = {}) =>
  cn(
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-55',
    // Dokunmatik ekranda dokunma alanı görünmeden 44 px'e büyür (hiz-erisilebilirlik-08; bkz. globals.css .tap-44).
    'tap-44',
    sizes[size],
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

/**
 * Ar-Ge tur 7: sayfa başlığındaki tehlikeli işlemler (Arşivle, Pasife al, İptal et, Feshet) bu grupta, asıl işlemlerin
 * sonunda ve ince bir çizgiyle ayrı durur; kazara asıl düğme yerine basılmasın.
 */
export function DangerActions({ children, className }: { children: ReactNode; className?: string }) {
  // Gösterilecek düğme yoksa (yetki yok, kayıt arşivli...) boş çizgi kalmasın.
  if (Children.toArray(children).length === 0) return null;
  return (
    <div data-testid="danger-actions" className={cn('flex flex-wrap gap-2 sm:ms-2 sm:border-s sm:border-line sm:ps-4', className)}>
      {children}
    </div>
  );
}
