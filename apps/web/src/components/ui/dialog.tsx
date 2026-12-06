'use client';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md';
};

export function Dialog({ open, onOpenChange, title, description, children, footer, size = 'sm' }: Props) {
  const t = useTranslations('common');
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-ink/40 backdrop-blur-[1px] data-[state=open]:animate-in" />
        <D.Content
          className={`fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-2xl bg-surface shadow-xl sm:inset-x-auto sm:start-1/2 sm:top-1/2 sm:bottom-auto sm:w-full sm:-translate-y-1/2 sm:rounded-2xl ltr:sm:-translate-x-1/2 rtl:sm:translate-x-1/2 ${size === 'sm' ? 'sm:max-w-md' : 'sm:max-w-xl'}`}
          aria-describedby={description ? undefined : undefined}
        >
          <div className="flex items-start justify-between gap-4 px-5 pt-5">
            <div>
              <D.Title className="text-base font-semibold">{title}</D.Title>
              {description ? (
                <D.Description className="mt-1 text-sm text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close className="-m-1.5 rounded-md p-1.5 text-muted hover:bg-canvas" aria-label={t('close')}>
              <X className="size-4.5" />
            </D.Close>
          </div>
          {children && <div className="px-5 pt-4">{children}</div>}
          {footer && <div className="flex flex-col-reverse gap-2 px-5 pt-5 pb-5 sm:flex-row sm:justify-end">{footer}</div>}
          {!footer && <div className="pb-5" />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
