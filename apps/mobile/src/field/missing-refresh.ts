/**
 * 24.12.2026 denetim (mobil-02): bildirimden açılan arıza/iş henüz telefondaki pakette yoksa ekran, "telefonda yok"
 * demeden önce paketi kendisi BİR KEZ yeniler. Saf karar (ekran ve test kullanır):
 * - AUTO: şimdi kendiliğinden yenile · WAIT: yenileme sürüyor (boş ekran yerine "yükleniyor")
 * - MANUAL: denendi, yine yok (ya da çekim yok): mesaj + "Yenile" düğmesi · NONE: kayıt var
 */
export type MissingRefresh = 'NONE' | 'AUTO' | 'WAIT' | 'MANUAL';

export function missingRefresh(s: { found: boolean; loading: boolean; online: boolean; tried: boolean; syncing: boolean }): MissingRefresh {
  if (s.found) return 'NONE';
  if (s.loading || s.syncing) return 'WAIT';
  if (!s.tried && s.online) return 'AUTO';
  return 'MANUAL';
}
