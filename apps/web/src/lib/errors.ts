'use client';
import { useTranslations } from 'next-intl';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { toast } from 'sonner';
import { ApiError } from './api';

/** API hatasını kullanıcının dilinde metne çevirir. */
export function useErrorText() {
  const t = useTranslations();
  return (err: unknown): string => {
    if (err instanceof ApiError) {
      const key = err.body.messageKey;
      if (t.has(key)) return t(key, (err.body.meta ?? {}) as Record<string, string | number>);
    }
    return t('errors.internal');
  };
}

/** Sunucu alan hatalarını forma yerleştirir; alan dışı hatayı bildirim olarak gösterir. */
export function useApplyServerError<T extends FieldValues>(setError: UseFormSetError<T>) {
  const text = useErrorText();
  return (err: unknown) => {
    if (err instanceof ApiError && err.body.fields && Object.keys(err.body.fields).length) {
      for (const [k, v] of Object.entries(err.body.fields)) setError(k as Path<T>, { message: v });
      return;
    }
    toast.error(text(err));
  };
}
