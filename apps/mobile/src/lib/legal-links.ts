/**
 * mobil-23 — uygulama içinde "Gizlilik" ve "Destek" bağlantıları (Apple 5.1.1: gizlilik politikası uygulamanın içinde
 * kolay bulunur yerde olmalı). Adresler derleme ayarından gelir (EXPO_PUBLIC_PRIVACY_URL / EXPO_PUBLIC_SUPPORT_URL);
 * boşsa web adresinin altındaki /gizlilik ve /destek kullanılır. Yalnız http(s) adresi kabul edilir.
 */
export interface LegalLinks {
  privacy: string;
  support: string;
}

function pick(value: string | undefined, fallback: string): string {
  const v = (value ?? '').trim();
  return /^https?:\/\/[^\s]+$/i.test(v) ? v : fallback;
}

export function legalLinks(env: { privacy?: string; support?: string }, webUrl: string): LegalLinks {
  const base = webUrl.replace(/\/+$/, '');
  return { privacy: pick(env.privacy, `${base}/gizlilik`), support: pick(env.support, `${base}/destek`) };
}
