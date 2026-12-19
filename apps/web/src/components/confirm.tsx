'use client';
import { CircleHelp, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  /** Geri dönülmez işlem: uyarı ikonu + kırmızı onay düğmesi. */
  danger?: boolean;
  busy?: boolean;
  /** Ör. gerekçe yazılmadan onay düğmesi pasif. */
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
  /** Gerekçe, tarih gibi ek alanlar (isteğe bağlı). */
  children?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
};

/**
 * Ar-Ge tur 7: tek onay penceresi kalıbı. İkon + soru başlığı + sonuç cümlesi + çerçeveli "Vazgeç" + işin adıyla
 * kırmızı (tehlikeli) ya da mavi düğme. Gerekçe isteyen iptal/fesih pencereleri de bunu kullanır.
 */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, danger, busy, confirmDisabled, onConfirm, children, size }: ConfirmDialogProps) {
  const t = useTranslations('common');
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      icon={danger ? <TriangleAlert /> : <CircleHelp />}
      tone={danger ? 'danger' : 'brand'}
      size={size}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={confirmDisabled} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/** Geri alınması zor işlemler için onay penceresi (ek alan istemeyenler). */
export function useConfirm() {
  const [state, setState] = useState<{
    title: ReactNode;
    description?: ReactNode;
    confirmLabel: ReactNode;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const dialog = (
    <ConfirmDialog
      open={!!state}
      onOpenChange={(o) => !o && setState(null)}
      title={state?.title}
      description={state?.description}
      confirmLabel={state?.confirmLabel}
      danger={state?.danger}
      busy={busy}
      onConfirm={async () => {
        if (!state) return;
        setBusy(true);
        try {
          await state.run();
          setState(null);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
  return { confirm: setState, dialog };
}
