'use client';
import { Archive, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

type ArchiveOptions = {
  path: string;
  title: ReactNode;
  text: ReactNode;
  doneArchive: string;
  doneRestore: string;
  onDone: () => void;
  /** Hatayı kendisi ele alırsa true döner (ör. bakiyesi olan cari: "pasife al" önerisi). */
  onError?: (e: unknown) => boolean;
};

/** Arşivleme işlemi: düğme ve "⋯" menüsü aynı onayı ve aynı uç noktayı kullanır. `dialog` sayfaya çizilmelidir. */
export function useArchive({ path, title, text, doneArchive, doneRestore, onDone, onError }: ArchiveOptions) {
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
  return {
    dialog,
    restore: () => run('restore'),
    askArchive: () => confirm({ title, description: text, confirmLabel: t('archive'), danger: true, run: () => run('archive') }),
  };
}

/** Arşivle / arşivden çıkar düğmesi (onay penceresiyle). Kayıt silinmez. */
export function ArchiveButton({
  archived,
  compact,
  ...options
}: ArchiveOptions & {
  /** Telefonda yalnız simge (başlıktaki düğmeler tek satıra sığsın; Cenk 20.12 düğme yerleşimi). */
  compact?: boolean;
  archived: boolean;
}) {
  const t = useTranslations('common');
  const { dialog, restore, askArchive } = useArchive(options);
  return (
    <>
      {dialog}
      {archived ? (
        <Button variant="secondary" onClick={restore}>
          <RotateCcw className="size-4" aria-hidden />
          {t('restore')}
        </Button>
      ) : (
        <Button variant="dangerOutline" className={compact ? 'max-sm:w-10 max-sm:px-0' : undefined} onClick={askArchive}>
          <Archive className="size-4" aria-hidden />
          <span className={compact ? 'max-sm:sr-only' : undefined}>{t('archive')}</span>
        </Button>
      )}
    </>
  );
}
