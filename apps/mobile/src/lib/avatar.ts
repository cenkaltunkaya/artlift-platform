/**
 * Kişinin yuvarlak resmi için saf yardımcılar (web `components/ui/avatar.tsx` ile aynı kurallar; 23.12.2026).
 * - Personel/kendi kaydı: `/api/v1/users/:id/photo?v=<dosya kimliği>` (fotoğraf değişince adres değişir, önbellek yenilenir).
 * - Müşteri ekranlarında personel: sunucunun verdiği imzalı adres (`photoUrl`, `technicianPhotoUrl`, `authorPhotoUrl`).
 * Saf modül: React Native'e bağımlı değil (testte doğrudan çağrılır).
 */

export type AvatarUser = { id: string; firstName: string; lastName: string; photoFileId?: string | null };
export type AvatarPerson = { name: string; photoUrl?: string | null };

/** "Emre K." → "EK"; tek kelimede ilk harf. */
export function nameInitials(name: string) {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return `${w[0]?.charAt(0) ?? ''}${w.length > 1 ? w[w.length - 1]!.charAt(0) : ''}`.toLocaleUpperCase('tr');
}

export function userInitials(u: { firstName: string; lastName: string }) {
  return `${u.firstName.trim().charAt(0)}${u.lastName.trim().charAt(0)}`.toLocaleUpperCase('tr');
}

/** Kişinin fotoğraf yolu (web `userPhotoSrc` ile aynı); fotoğrafı yoksa null. */
export const userPhotoPath = (u: { id: string; photoFileId?: string | null }) => (u.photoFileId ? `/api/v1/users/${u.id}/photo?v=${u.photoFileId}` : null);

export function avatarFor(user: AvatarUser | AvatarPerson): { initials: string; path: string | null } {
  if ('name' in user) return { initials: nameInitials(user.name), path: user.photoUrl ?? null };
  return { initials: userInitials(user), path: userPhotoPath(user) };
}

/**
 * Sunucunun verdiği yolu (`/api/v1/...`) uygulamanın API adresine göre tam adrese çevirir. API adresi
 * `https://panel.artlift.com.tr/api/v1` gibi bir önek taşır; fotoğraf yolu da `/api/v1` ile başlar, önek iki kez yazılmaz.
 * Başka bir sunucuya giden tam adres kabul edilmez (giriş başlıkları yalnız kendi sunucumuza gider).
 */
export function absolutePhotoUrl(path: string | null | undefined, apiUrl: string): string | null {
  if (!path) return null;
  const m = /^(https?:\/\/[^/]+)/i.exec(apiUrl);
  if (!m) return null;
  const origin = m[1]!;
  if (/^https?:\/\//i.test(path)) return path.toLowerCase().startsWith(`${origin.toLowerCase()}/`) ? path : null;
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  const prefix = apiUrl.slice(origin.length).replace(/\/$/, '');
  // API önekinin sonunda /api/v1 varsa (ör. https://x.com.tr/api/v1) yol köke göre yazılır.
  const base = prefix.endsWith('/api/v1') ? `${origin}${prefix.slice(0, -'/api/v1'.length)}` : origin;
  return `${base}${path}`;
}

/** Yükleme yanıtındaki adresten dosya kimliği (`?v=`); web `ProfilePhoto` ile aynı. */
export function photoVersion(photoUrl: string | null | undefined): string | null {
  if (!photoUrl) return null;
  const m = /[?&]v=([^&#]+)/.exec(photoUrl);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** Kare kırpma: seçilen resmin ortasından en büyük kare (galeri kırpması tam kare vermezse). */
export function centerSquare(width: number, height: number): { originX: number; originY: number; width: number; height: number } {
  const side = Math.max(1, Math.floor(Math.min(width, height)));
  return { originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side };
}

/** Sunucuya giden kare fotoğrafın kenarı (px; web ile aynı). */
export const PROFILE_PHOTO_PX = 512;
