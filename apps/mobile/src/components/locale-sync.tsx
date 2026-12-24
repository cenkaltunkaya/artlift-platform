import { useEffect, useRef } from 'react';
import { useApp } from '../app-state';
import { useLocale } from '../i18n';
import { localeSync } from '../i18n/locale-sync';
import { kv, KV } from '../lib/kv';

/**
 * mobil-24 — uygulamanın dili ile hesaptaki dil eşit tutulur: uygulamada değişen dil hesaba yazılır (bildirim ve SMS
 * dili sunucuda bu kayıtla üretilir), hesapta değişen dil (web) uygulamaya gelir. Çekim yoksa yazma bekler.
 */
export function LocaleSync() {
  const { session, services, online } = useApp();
  const { locale, adoptLocale, dirtyTick, ready } = useLocale();
  const busy = useRef(false);
  const signedIn = session.status === 'signedIn';
  const account = signedIn ? session.me.user.locale : null;
  useEffect(() => {
    if (!signedIn || !ready || busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        const dirty = (await kv.get(KV.localeDirty)) === '1';
        const act = localeSync({ current: locale, account, dirty });
        if (act.kind === 'adopt') adoptLocale(act.locale);
        else if (act.kind === 'clear') await kv.set(KV.localeDirty, null);
        else if (act.kind === 'push' && online) {
          await services.api.request('/me', { method: 'PATCH', body: { locale: act.locale } });
          // Önce kişi bilgisi yenilenir (hesaptaki dil artık yeni dil), sonra işaret kalkar; tersi eski dile döndürürdü.
          await services.session.reloadMe();
          await kv.set(KV.localeDirty, null);
        }
      } catch {
        /* yazılamadı: işaret durur, bağlantı gelince ya da sonraki açılışta yeniden denenir */
      } finally {
        busy.current = false;
      }
    })();
  }, [signedIn, ready, account, locale, dirtyTick, online, services, adoptLocale]);
  return null;
}
