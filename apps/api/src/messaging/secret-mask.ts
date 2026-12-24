import type { MessageKind } from '@artlift/shared';

/**
 * Denetim 24.12.2026 (guvenlik-01): içinde tek kullanımlık kod ya da şifre belirleme bağlantısı taşıyan mesaj türleri.
 * Bu türlerin gövdesi Mesajlar kaydında ve API yanıtında HİÇ KİMSEYE (firma sahibi dahil) açık dönmez; gönderim
 * bittikten sonra veritabanındaki gövde de maskelenir. Yeni bir "kod / şifre bağlantısı" mesajı eklenirse buraya yazılır.
 */
const SECRET_KINDS: ReadonlySet<string> = new Set<MessageKind>(['PASSWORD_RESET', 'PASSWORD_RESET_EMAIL', 'PORTAL_ADDED', 'PORTAL_REGISTER_CODE']);

/** Gönderim bitince veritabanındaki gövdesi de maskelenen türler (yeniden gönderilemeyen, süreli mesajlar). */
const SCRUB_KINDS: ReadonlySet<string> = new Set<MessageKind>(['PASSWORD_RESET', 'PASSWORD_RESET_EMAIL', 'PORTAL_REGISTER_CODE']);

export const SECRET_MASK = '******';

export const isSecretKind = (kind: string): boolean => SECRET_KINDS.has(kind);
export const isScrubbedKind = (kind: string): boolean => SCRUB_KINDS.has(kind);

/** Gövdedeki bağlantıları ve 4+ haneli sayıları (kod) gizler; metnin geri kalanı okunur kalır. */
export function maskSecrets(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, SECRET_MASK).replace(/\d{4,}/g, SECRET_MASK);
}

/** Mesaj kaydında gösterilecek gövde: gizli türlerde maskeli, diğerlerinde olduğu gibi. */
export const visibleBody = (kind: string, body: string): string => (isSecretKind(kind) ? maskSecrets(body) : body);
