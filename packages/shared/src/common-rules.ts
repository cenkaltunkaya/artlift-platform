import type { Permission } from './permissions.js';

/**
 * Denetim 24.12.2026, mimari-24: web ve telefonda ayrı ayrı yazılmış küçük kuralların tek kaynağı.
 * Biri değişip diğeri unutulursa iki ekran farklı davranmasın diye buradan içe aktarılır.
 */

/**
 * Saha kişisi (teknisyen) mi: ofis listelerini görmeyen, arıza alan ya da bakım yapan kişi.
 * Web menüsü, telefondaki alt çubuk ve hızlı menü aynı ayrımı kullanır.
 */
export function isFieldPerson(can: (p: Permission) => boolean): boolean {
  const office = can('fault.read') || can('quote.read');
  return !office && (can('fault.claim') || can('maintenance.perform'));
}

/**
 * Bakiyenin yönü: + müşteri bize borçlu (debit), − alacaklı (credit), sıfır (zero).
 * Tutar metin olarak gelir ("1250.50", "-30.00"); sayıya çevrilmez (para için float kullanılmaz).
 */
export function balanceSide(v: string | null | undefined): 'debit' | 'credit' | 'zero' {
  const s = (v ?? '').trim();
  if (!/[1-9]/.test(s)) return 'zero';
  return s.startsWith('-') ? 'credit' : 'debit';
}

/** Görünen adın baş harfleri (avatar): "Emre K." → "EK", "Ali Veli Kaya" → "AK"; tek kelimede ilk harf. */
export function initialsOfName(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return `${w[0]?.charAt(0) ?? ''}${w.length > 1 ? w[w.length - 1]!.charAt(0) : ''}`.toLocaleUpperCase('tr');
}
