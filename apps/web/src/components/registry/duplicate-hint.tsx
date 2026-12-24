'use client';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { isStandalone } from '@/lib/standalone';
import { Alert } from '@/components/ui/misc';

/** Olası mükerrer kayıtları gösterir; kaydetmeyi engellemez. */
export function DuplicateHint({ title, items }: { title: ReactNode; items: { id: string; href: string; label: string }[] }) {
  // Ana ekran uygulamasında yeni sekme geri/kapat düğmesi olmayan bir sayfa açar (denetim 24.12, web-kod-13):
  // orada bağlantı aynı pencerede açılır (geri düğmesiyle forma dönülür; çıkışta kaydedilmemiş değişiklik sorulur).
  const [standalone, setStandalone] = useState(false);
  useEffect(() => setStandalone(isStandalone()), []);
  if (!items.length) return null;
  return (
    <Alert tone="warning">
      <p className="font-medium">{title}</p>
      <ul className="mt-1 list-disc ps-5">
        {items.map((i) => (
          <li key={i.id}>
            <Link href={i.href} {...(standalone ? {} : { target: '_blank' })} className="underline underline-offset-2">
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
