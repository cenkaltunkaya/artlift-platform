/**
 * mobil-24 — dil hesabın ayarıdır (bildirim ve SMS dili sunucudaki kayıtlı dille üretilir). Saf karar; testli.
 * - Kullanıcı dili BU telefonda değiştirdiyse ve henüz hesaba yazılamadıysa (`dirty`): hesaba yaz (`push`).
 * - Aksi halde hesaptaki dil geçerlidir (`adopt`): ilk girişte ve web'de dil değişince uygulama ona uyar.
 * - Hesaptaki dil desteklenmiyorsa (eski "ar" kaydı vb.) dokunulmaz; uygulama cihaz/telefon seçimiyle kalır.
 */
export const SYNC_LOCALES = ['tr', 'en'] as const;
export type SyncLocale = (typeof SYNC_LOCALES)[number];

export type LocaleSyncAction = { kind: 'push'; locale: SyncLocale } | { kind: 'adopt'; locale: SyncLocale } | { kind: 'clear' } | { kind: 'none' };

const ok = (v: string | null | undefined): v is SyncLocale => !!v && (SYNC_LOCALES as readonly string[]).includes(v);

export function localeSync(a: { current: string; account: string | null | undefined; dirty: boolean }): LocaleSyncAction {
  if (a.dirty) {
    if (!ok(a.current)) return { kind: 'clear' };
    return a.account === a.current ? { kind: 'clear' } : { kind: 'push', locale: a.current };
  }
  if (ok(a.account) && a.account !== a.current) return { kind: 'adopt', locale: a.account };
  return { kind: 'none' };
}
