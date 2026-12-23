'use client';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

export type AvatarUser = { id: string; firstName: string; lastName: string; photoFileId?: string | null };
/**
 * Portalda görünen personel (23.12.2026): adı kısaltılmış ("Emre K.") ve fotoğraf adresi sunucudan imzalı gelir
 * (müşteri kimlikle fotoğraf açamaz; docs/01 "Profil fotoğrafı").
 */
export type AvatarPerson = { name: string; photoUrl?: string | null };

/** "Emre K." → "EK"; tek kelimede ilk harf. */
const nameInitials = (name: string) => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return `${w[0]?.charAt(0) ?? ''}${w.length > 1 ? w[w.length - 1]!.charAt(0) : ''}`.toLocaleUpperCase('tr');
};

/** Profil fotoğrafının adresi; `v` dosya kimliğidir (fotoğraf değişince tarayıcı önbelleği kendiliğinden yenilenir). */
export const userPhotoSrc = (u: { id: string; photoFileId?: string | null }) => (u.photoFileId ? `/api/v1/users/${u.id}/photo?v=${u.photoFileId}` : null);

const SIZES = {
  sm: 'size-8 text-xs',
  md: 'size-9 text-[13px]',
  lg: 'size-10 text-sm',
  xl: 'size-14 text-lg',
  '2xl': 'size-20 text-2xl',
} as const;

const TONES = {
  brand: 'bg-brand text-on-brand',
  soft: 'bg-brand-soft text-brand-strong',
  muted: 'bg-canvas text-muted',
} as const;

/**
 * Kişinin yuvarlak resmi (22.12.2026): profil fotoğrafı varsa o, yoksa baş harfler. Adın yanında kullanıldığı için
 * süslemedir (ekran okuyucu adı zaten okur); fotoğraf açılamazsa baş harflere döner.
 */
export function Avatar({ user, size = 'sm', tone = 'soft', className }: { user: AvatarUser | AvatarPerson; size?: keyof typeof SIZES; tone?: keyof typeof TONES; className?: string }) {
  const person = 'name' in user;
  const src = person ? (user.photoUrl ?? null) : userPhotoSrc(user);
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!src && failed !== src;
  return (
    <span aria-hidden className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold', SIZES[size], TONES[tone], className)}>
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" data-testid="avatar-photo" className="size-full object-cover" loading="lazy" decoding="async" onError={() => setFailed(src)} />
      ) : (
        person ? nameInitials(user.name) : initials(user)
      )}
    </span>
  );
}
