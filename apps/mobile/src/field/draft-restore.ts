import type { OutboxItem } from '../offline/types';

/**
 * 24.12.2026 denetim (mobil-09): sunucu formu (bakım tamamlama, arıza kapatma) kabul etmezse teknisyenin yazdıkları
 * kaybolmaz; form YENİ tekil kimlikle geri yüklenir (reddedilen kimlik yeniden kullanılmaz).
 * Fotoğraf ve imza dosyaları ret kaydıyla birlikte ofise gider ve telefondan silinir; ret ofise henüz iletilemediyse
 * (çekim gitti) dosyalar reddedilen kaydın klasöründe durur. İki durumda da yeni taslağa TAŞINMAZ (olmayan ya da
 * başka kayda ait dosyayı göstermesin); seçimler, parçalar, not ve imzalayanın adı korunur.
 */
export function draftAfterRejection<D extends { clientId: string; photos: unknown[] }>(draft: D, newClientId: string): D {
  return { ...draft, clientId: newClientId, photos: [] };
}

/** Gönderim sonucu ret mi (form geri yüklenecek, ekranda kalınacak). */
export const isRejected = (r: { kind: string; item: Pick<OutboxItem, 'status'> | null }) => r.kind === 'UNPROCESSED';
