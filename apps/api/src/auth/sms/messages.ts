const TEXTS = {
  PASSWORD_RESET: {
    tr: (code: string) => `Artlift şifre sıfırlama kodunuz: ${code}. 5 dakika geçerlidir. Kimseyle paylaşmayın.`,
    en: (code: string) => `Your Artlift password reset code: ${code}. Valid for 5 minutes. Do not share it.`,
    ar: (code: string) => `رمز إعادة تعيين كلمة المرور في Artlift: ${code}. صالح لمدة 5 دقائق. لا تشاركه مع أحد.`,
  },
} as const;

export function smsText(kind: keyof typeof TEXTS, locale: string, code: string): string {
  const set = TEXTS[kind];
  const fn = (set as Record<string, (c: string) => string>)[locale] ?? set.tr;
  return fn(code);
}
