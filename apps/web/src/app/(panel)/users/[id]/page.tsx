'use client';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { use, useEffect } from 'react';
import { Skeleton } from '@/components/ui/misc';
import { UserAccount } from '@/components/users/user-account';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { userHref } from '@/lib/staff';
import type { User } from '@/lib/types';

/**
 * Giriş hesabı sayfası. Kişinin tek sayfası personel kartıdır (denetim 24.12.2026, urun-30): kartı görebilen, eski
 * bağlantı ya da bildirimle buraya gelince kartın "Giriş ve rol" sekmesine geçer. Müşteri hesabı ve kart yetkisi
 * olmayan kullanıcı için hesap burada açılır.
 */
export default function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const can = useCan();
  const router = useRouter();
  const user = useQuery({ queryKey: ['user', id], queryFn: () => api<User>(`/users/${id}`) });
  const target = user.data ? userHref(user.data, can('staff.read')) : null;
  const moved = !!target && target !== `/users/${id}`;
  useEffect(() => {
    if (moved) router.replace(target);
  }, [moved, target, router]);
  if (moved) return <Skeleton className="h-96" />;
  return <UserAccount id={id} />;
}
