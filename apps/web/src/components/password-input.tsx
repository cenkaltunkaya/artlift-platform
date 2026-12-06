'use client';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { forwardRef, useState, type InputHTMLAttributes } from 'react';
import { Input } from './ui/field';

export const PasswordInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function PasswordInput(
  props,
  ref,
) {
  const [show, setShow] = useState(false);
  const t = useTranslations('auth');
  return (
    <div className="relative">
      <Input ref={ref} type={show ? 'text' : 'password'} className="pe-11" {...props} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute inset-y-0 end-0 flex w-11 items-center justify-center text-muted hover:text-ink"
        aria-label={show ? t('hidePassword') : t('showPassword')}
        aria-pressed={show}
      >
        {show ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
      </button>
    </div>
  );
});
