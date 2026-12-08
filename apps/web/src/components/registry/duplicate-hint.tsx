'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/misc';

/** Olası mükerrer kayıtları gösterir; kaydetmeyi engellemez. */
export function DuplicateHint({ title, items }: { title: ReactNode; items: { id: string; href: string; label: string }[] }) {
  if (!items.length) return null;
  return (
    <Alert tone="warning">
      <p className="font-medium">{title}</p>
      <ul className="mt-1 list-disc ps-5">
        {items.map((i) => (
          <li key={i.id}>
            <Link href={i.href} target="_blank" className="underline underline-offset-2">
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
