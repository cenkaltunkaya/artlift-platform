/**
 * Ortak telefon/tablet (denetim 24.12.2026, web-kod-17): cihaza BAŞKA biri giriş yaptığında önceki kişinin kişisel
 * izleri silinir: son aramalar, yarım harcama/tahsilat girişi, saha cari listesi kopyası, yarım teklif.
 * Aynı kişi yeniden girerse hiçbir şey silinmez. İşe bağlı form taslakları (bakım/arıza/denetim) ve gönderilmeyi
 * bekleyen kayıtlar SİLİNMEZ: bekleyenler sahibinin adına durur, yalnız o yeniden girince gönderilir (lib/offline-queue.ts).
 */
const DEVICE_USER = 'artlift.device-user';
const PERSONAL = ['artlift.search.recent.', 'artlift.exp-draft', 'artlift.collect-draft.', 'artlift.field-customers', 'artlift.opening-suggest.', 'artlift.quote-draft.'];

export function claimDevice(userId: string) {
  try {
    const prev = localStorage.getItem(DEVICE_USER);
    if (prev === userId) return;
    if (prev) {
      const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k);
      for (const k of keys) {
        // Yeni kişinin kendi anahtarları (kimliğiyle biten) kalır.
        if (PERSONAL.some((p) => k.startsWith(p)) && !k.endsWith(`.${userId}`)) localStorage.removeItem(k);
      }
    }
    localStorage.setItem(DEVICE_USER, userId);
  } catch {
    /* depolama kapalı */
  }
}
