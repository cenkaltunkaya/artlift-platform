/**
 * Etiket yazdırılacak asansörler sayfalar arası oturum belleğinde taşınır
 * (yüzlerce kimlik adres satırına sığmaz).
 */
const KEY = 'artlift.labelIds';

export function setLabelIds(ids: string[]) {
  sessionStorage.setItem(KEY, JSON.stringify(ids));
}

export function getLabelIds(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
