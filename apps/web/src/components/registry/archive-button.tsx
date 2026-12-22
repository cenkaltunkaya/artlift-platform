'use client';
import { Archive, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/** Arşivle / arşivden çıkar düğmesi (onay penceresiyle). Kayıt silinmez. */
export function ArchiveButton({
  path,
  archived,
  title,
  text,
  doneArchive,
  doneRestore,
  onDone,
  onError,
  compact,
}: {
  /** Telefonda yalnız simge (başlıktaki düğmeler tek satıra sığsın; Cenk 20.12 düğme yerleşimi). */
  compact?: boolean;
  path: string;
  archived: boolean;
  title: ReactNode;
  text: ReactNode;
  doneArchive: string;
  doneRestore: string;
  onDone: () => void;
  /** Hatayı kendisi ele alırsa true döner (ör. bakiyesi olan cari: "pasife al" önerisi). */
  onError?: (e: unknown) => boolean;
}) {
  const t = useTranslations('common');
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const run = async (action: 'archive' | 'restore') => {
    try {
      await post(`${path}/${action}`);
      toast.success(action === 'archive' ? doneArchive : doneRestore);
      onDone();
    } catch (e) {
      if (onError?.(e)) return;
      toast.error(errorText(e));
    }
  };
  return (
    <>
      {dialog}
      {archived ? (
        <Button variant="secondary" onClick={() => run('restore')}>
          <RotateCcw className="size-4" aria-hidden />
          {t('restore')}
        </Button>
      ) : (
        <Button
          variant="dangerOutline"
          className={compact ? 'max-sm:w-10 max-sm:px-0' : undefined}
          onClick={() => confirm({ title, description: text, confirmLabel: t('archive'), danger: true, run: () => run('archive') })}
        >
          <Archive className="size-4" aria-hidden />
          <span className={compact ? 'max-sm:sr-only' : undefined}>{t('archive')}</span>
        </Button>
      )}
    </>
  );
}
