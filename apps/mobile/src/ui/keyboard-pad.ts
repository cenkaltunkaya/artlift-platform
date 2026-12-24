/**
 * 24.12.2026 denetim (mobil-07) — klavye boşluğunun saf hesabı (Android). Android'de pencere klavye açılınca kendisi
 * küçülüyorsa (eski davranış) ek boşluk GEREKMEZ; kenardan kenara çizimde (Android 15+) pencere küçülmez ve klavye
 * içeriğin üstüne biner: o zaman kaydırılan içeriğin altına klavye yüksekliği kadar boşluk eklenir.
 * `fullHeight`: ekranın klavyesiz yüksekliği · `currentHeight`: şu anki yüksekliği · `keyboardHeight`: klavye (0 = kapalı).
 */
export function androidKeyboardPad(a: { fullHeight: number; currentHeight: number; keyboardHeight: number }): number {
  if (a.keyboardHeight <= 0) return 0;
  const shrunk = Math.max(0, a.fullHeight - a.currentHeight);
  // Pencere klavyenin en az yarısı kadar küçüldüyse sistem yer açmıştır.
  if (shrunk >= a.keyboardHeight / 2) return 0;
  return Math.round(a.keyboardHeight - shrunk);
}
