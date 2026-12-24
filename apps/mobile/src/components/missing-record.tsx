import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useApp } from '../app-state';
import { missingRefresh } from '../field/missing-refresh';
import { Button, Empty, P } from '../ui/kit';

/**
 * mobil-02: bildirimden açılan kayıt (arıza, iş emri, bakım) telefondaki pakette yoksa paket BİR KEZ kendiliğinden
 * yenilenir; yine yoksa mesaj ve "Yenile" düğmesi gösterilir (çekim yoksa düğme sönük, sebebi altında).
 */
export function MissingRecord({ text, loading }: { text: string; loading: boolean }) {
  const { online, syncing, syncNow } = useApp();
  const t = useTranslations('mobile.common');
  const tried = useRef(false);
  const [, bump] = useState(0);
  const state = missingRefresh({ found: false, loading, online, tried: tried.current, syncing });

  useEffect(() => {
    if (state !== 'AUTO') return;
    tried.current = true;
    bump((n) => n + 1);
    void syncNow();
  }, [state, syncNow]);

  if (state !== 'MANUAL')
    return (
      <P small muted>
        {t('loading')}
      </P>
    );
  return (
    <>
      <Empty text={text} />
      <Button
        variant="secondary"
        title={t('refresh')}
        testID="missing-refresh"
        disabled={!online}
        disabledReason={online ? undefined : t('needsConnection')}
        onPress={() => void syncNow()}
      />
    </>
  );
}
