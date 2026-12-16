'use client';
import { CircleHelp, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';

/** Geri alınması zor işlemler için onay penceresi. */
export function useConfirm() {
  const t = useTranslations('common');
  const [state, setState] = useState<{
    title: ReactNode;
    description?: ReactNode;
    confirmLabel: ReactNode;
    danger?: boolean;
    run: () => Promise<void>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const dialog = (
    <Dialog
      open={!!state}
      onOpenChange={(o) => !o && !busy && setState(null)}
      title={state?.title}
      description={state?.description}
      icon={state?.danger ? <TriangleAlert /> : <CircleHelp />}
      tone={state?.danger ? 'danger' : 'brand'}
      footer={
        <>
          <Button variant="secondary" onClick={() => setState(null)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant={state?.danger ? 'danger' : 'primary'}
            loading={busy}
            onClick={async () => {
              if (!state) return;
              setBusy(true);
              try {
                await state.run();
                setState(null);
              } finally {
                setBusy(false);
              }
            }}
          >
            {state?.confirmLabel}
          </Button>
        </>
      }
    />
  );
  return { confirm: setState, dialog };
}
