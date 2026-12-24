import { localParts } from '@artlift/shared';

/**
 * Denetim 24.12.2026 (backend-saha-11): personele giden ACİL OLMAYAN hatırlatmalar (iş emri "yarın başlıyor" / "bitiş
 * tarihi geçti", etiket ve kusur son tarihi, randevu hatırlatması…) gün döndüğü ilk taramada, gece 00:00–01:00 arasında
 * telefona düşüyordu. Bu taramalar yalnız Türkiye saatiyle 08:30–21:00 arasında çalışır (müşteri mesajlarındaki sessiz
 * saatle aynı aralık). Taramalar kendi "gönderildi" işaretini tuttuğu için geceyi atlamak hatırlatmayı kaybettirmez:
 * sabahki ilk taramada gider. Mahsur kalma, arıza ve parça talebi gibi acil bildirimler bu kurala girmez.
 */
export const STAFF_REMINDER_START_MINUTES = 8 * 60 + 30;
export const STAFF_REMINDER_END_MINUTES = 21 * 60;

export function inStaffReminderWindow(now: Date): boolean {
  const { minutes } = localParts(now);
  return minutes >= STAFF_REMINDER_START_MINUTES && minutes < STAFF_REMINDER_END_MINUTES;
}
