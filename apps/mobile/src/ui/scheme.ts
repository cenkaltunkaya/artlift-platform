/**
 * mobil-27 — tema seçimi: "Telefonla aynı" (varsayılan; bugüne kadarki davranış), "Açık", "Koyu". Saf; testli.
 * Seçim telefonda saklanır (KV.colorScheme) ve açılışta uygulanır.
 */
export const SCHEMES = ['system', 'light', 'dark'] as const;
export type SchemeChoice = (typeof SCHEMES)[number];

export function parseScheme(raw: string | null | undefined): SchemeChoice {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

/** React Native'e verilecek değer: 'unspecified' = telefonun teması. */
export function appearanceFor(choice: SchemeChoice): 'light' | 'dark' | 'unspecified' {
  return choice === 'system' ? 'unspecified' : choice;
}

/** Saklanacak değer: "Telefonla aynı" seçilince kayıt silinir. */
export const storedScheme = (choice: SchemeChoice): string | null => (choice === 'system' ? null : choice);
