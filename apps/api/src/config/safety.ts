/**
 * Denetim 24.12.2026 (guvenlik-28): canlıda (NODE_ENV=production) korumaları sessizce devre dışı bırakan ayarlar.
 * - sms_console: SMS sağlayıcısı bağlı değil; SMS'ler gitmeden "gönderildi" görünür.
 * - throttle_disabled / throttle_multiplier: hız sınırını kapatan/gevşeten deneme ayarı (canlıda YOK SAYILIR).
 * - cookie_insecure: oturum çerezi şifresiz bağlantıda da gönderilir.
 * Program bu ayarlarla açılmayı REDDETMEZ (yanlış bir ayar yüzünden canlı site kapanmasın; SMS sağlayıcısı henüz
 * bağlanmamış olabilir): açılışta kayda hata yazar, "Sorunları tara" kırmızı gösterir, deneme ayarlarını yok sayar.
 */
export type SafetyProblem = 'sms_console' | 'throttle_disabled' | 'throttle_multiplier' | 'cookie_insecure';

export const isProduction = (source: NodeJS.ProcessEnv = process.env) => source.NODE_ENV === 'production';

export function productionSafetyProblems(env: { NODE_ENV: string; COOKIE_SECURE: boolean; SMS_PROVIDER: string }, source: NodeJS.ProcessEnv = process.env): SafetyProblem[] {
  if (env.NODE_ENV !== 'production') return [];
  const out: SafetyProblem[] = [];
  if (env.SMS_PROVIDER === 'console') out.push('sms_console');
  if (source.THROTTLE_DISABLED === 'true') out.push('throttle_disabled');
  if ((Number(source.THROTTLE_MULTIPLIER ?? 1) || 1) > 1) out.push('throttle_multiplier');
  if (!env.COOKIE_SECURE) out.push('cookie_insecure');
  return out;
}

/** Hız sınırı kapalı mı: yalnız canlı DIŞINDA kapatılabilir (uçtan uca testler). */
export const throttleDisabled = (source: NodeJS.ProcessEnv = process.env) => source.THROTTLE_DISABLED === 'true' && !isProduction(source);
