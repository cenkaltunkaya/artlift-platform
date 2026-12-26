'use client';
import { keepOpenOnToast } from '@/lib/toast-touch';
import { Dialog as D } from 'radix-ui';
import { Check, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent, ReactNode } from 'react';
import { useBackClose } from '@/lib/back-nav';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** Başlığın yanında marka renginde kutu içinde gösterilen konu ikonu. */
  icon?: ReactNode;
  /** Geri alınamaz işlemlerde ikon kutusu kırmızı olur. */
  tone?: 'brand' | 'danger';
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** false: dışarı dokunma, Esc ve kapatma (X) çalışmaz; pencere yalnız alttaki düğmelerle kapanır. */
  dismissible?: boolean;
  /** false: yalnız dışarı tıklama kapatmaz (uzun form yanlışlıkla kapanmasın); Esc ve ✕ çalışır. */
  outsideClose?: boolean;
  /** Gövdede boşluk bırakılmaz (kendi bölüm boşlukları ve yapışkan Kaydet çubuğu olan uzun form). */
  flush?: boolean;
  /** Açılınca odağın gideceği yeri seçmek için (ör. basılı tutma menüsünde ilk işlem). */
  onOpenAutoFocus?: (e: Event) => void;
  /** Kapanınca odağın döneceği yeri seçmek için. */
  onCloseAutoFocus?: (e: Event) => void;
  /**
   * Verilirse üst satır iOS düzenine geçer (23.12.2026, erteleme penceresi): solda yuvarlak ✕, ortada başlık, sağda
   * yuvarlak ✓ (onaylar). Alttaki düğme satırı gerekmez. `subheader` başlığın altında, kaymayan alanda durur.
   */
  confirm?: { onConfirm: () => void; disabled?: boolean; busy?: boolean; label: string; testId?: string };
  subheader?: ReactNode;
};

const widths = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' };

/**
 * 24.12.2026 denetim (ekran-masaustu-saha-10): bilgisayarda pencere açılınca odak "Kapat" çarpısına değil, ilk
 * doldurulacak alana gider; alan yoksa alttaki ilk düğmeye (onay penceresinde "Vazgeç"). Dokunmatik ekranda eski
 * davranış korunur (alan odaklanırsa klavye açılıp pencereyi örter).
 */
function focusFirstField(e: Event) {
  if (typeof window === 'undefined' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const root = e.currentTarget as HTMLElement | null;
  const body = root?.querySelector<HTMLElement>('[data-dialog-body]');
  const field = body?.querySelector<HTMLElement>(
    'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), select:not([disabled])',
  );
  const target = field ?? root?.querySelector<HTMLElement>('[data-dialog-footer] button:not([disabled])');
  if (!target) return;
  e.preventDefault();
  target.focus();
}

/** Tek satırlık alanda Enter alttaki ana düğmeye basar (tam sayfa formlardaki gibi). Geri alınamaz pencerede çalışmaz. */
function submitOnEnter(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || e.shiftKey || e.altKey) return;
  const el = e.target as HTMLElement;
  if (!(el instanceof HTMLInputElement) || el.form) return;
  if (['checkbox', 'radio', 'file', 'button', 'submit', 'search'].includes(el.type) || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-expanded') === 'true') return;
  if (!el.closest('[data-dialog-body]')) return;
  // Yalnız tek ve belirgin ana düğme varsa (kırmızı/ikincil düğmeler Enter ile tetiklenmez).
  const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-dialog-footer] button.btn-primary');
  const primary = buttons[0];
  if (!primary || primary.disabled || buttons.length !== 1) return;
  e.preventDefault();
  primary.click();
}

/**
 * Ortada açılan pencere (telefonda alttan açılan sayfa). Başlık ve düğmeler sabit kalır, yalnızca içerik kayar;
 * açılış/kapanış yumuşak geçişlidir (hareket azaltma tercihinde geçiş yapılmaz). Telefonun geri tuşu ve kenardan
 * çekme ✕ ile aynıdır: yalnız pencere kapanır, sayfa yerinde kalır (canlı deneme 26.12.2026, cari Düzenle).
 */
export function Dialog({ open, onOpenChange, title, description, icon, tone = 'brand', children, footer, size = 'sm', dismissible = true, outsideClose = true, flush, onOpenAutoFocus, onCloseAutoFocus, confirm, subheader }: Props) {
  const t = useTranslations('common');
  useBackClose(open, () => {
    if (dismissible) onOpenChange(false);
  });
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="dialog-overlay fixed inset-0 z-50 bg-night/55 backdrop-blur-sm" />
        <D.Content
          onOpenAutoFocus={onOpenAutoFocus ?? focusFirstField}
          onKeyDown={tone === 'danger' ? undefined : submitOnEnter}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={dismissible ? undefined : (e) => e.preventDefault()}
          onPointerDownOutside={dismissible && outsideClose ? undefined : (e) => e.preventDefault()}
          onInteractOutside={dismissible && outsideClose ? keepOpenOnToast : (e) => e.preventDefault()}
          className={`dialog-content fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-3xl bg-surface shadow-lg ring-1 ring-black/5 sm:inset-x-auto sm:start-1/2 sm:top-1/2 sm:bottom-auto sm:max-h-[88dvh] sm:w-[calc(100%-2rem)] sm:-translate-y-1/2 sm:rounded-2xl sm:-translate-x-1/2 ${widths[size]}`}
        >
          <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line sm:hidden" />
          {confirm ? (
            <div className={`shrink-0 px-4 pt-3 pb-3 sm:px-5 sm:pt-4 ${children ? 'border-b border-line' : ''}`}>
              <div className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center gap-2">
                <D.Close
                  className="flex size-11 items-center justify-center rounded-full bg-canvas text-ink ring-1 ring-line transition-colors hover:bg-line/60"
                  aria-label={t('close')}
                >
                  <X className="size-5" aria-hidden />
                </D.Close>
                <D.Title className="truncate text-center text-lg leading-6 font-semibold tracking-tight text-ink">{title}</D.Title>
                <button
                  type="button"
                  onClick={confirm.onConfirm}
                  disabled={confirm.disabled || confirm.busy}
                  aria-label={confirm.label}
                  data-testid={confirm.testId}
                  className="flex size-11 items-center justify-center rounded-full bg-brand text-on-brand shadow-sm transition-colors hover:bg-brand-strong disabled:bg-canvas disabled:text-muted/60 disabled:shadow-none disabled:ring-1 disabled:ring-line"
                >
                  {confirm.busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Check className="size-5" strokeWidth={2.5} aria-hidden />}
                </button>
              </div>
              {description ? (
                <D.Description className="mt-1 text-center text-sm leading-5 text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
              {subheader && <div className="mt-3">{subheader}</div>}
            </div>
          ) : (
          <div className={`flex shrink-0 items-start gap-3.5 px-5 pt-4 pb-4 sm:px-6 sm:pt-5 ${children && !subheader ? 'border-b border-line' : ''}`}>
            {icon && (
              <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-xl [&>svg]:size-5 ${tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand'}`}>
                {icon}
              </span>
            )}
            <div className={`min-w-0 flex-1 ${icon && !description ? 'self-center' : ''}`}>
              <D.Title className="text-lg leading-6 font-semibold tracking-tight text-ink">{title}</D.Title>
              {description ? (
                <D.Description className="mt-0.5 text-sm leading-5 text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            {dismissible && (
            <D.Close
              className="-me-1.5 -mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-canvas hover:text-ink"
              aria-label={t('close')}
            >
              <X className="size-5" />
            </D.Close>
            )}
          </div>
          )}
          {!confirm && subheader && <div className="shrink-0 border-b border-line px-5 pb-3 sm:px-6">{subheader}</div>}
          {children && <div data-dialog-body className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${confirm ? 'pb-[max(1rem,env(safe-area-inset-bottom))]' : flush ? '' : `px-5 pt-5 sm:px-6 ${footer ? 'pb-5' : 'pb-[max(1.25rem,env(safe-area-inset-bottom))]'}`}`}>{children}</div>}
          {footer && (
            <div data-dialog-footer className="flex shrink-0 flex-col-reverse gap-2 border-t border-line bg-canvas/60 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:rounded-b-2xl sm:px-6 sm:pb-4">
              {footer}
            </div>
          )}
          {!footer && !children && <div className="pb-5" />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
