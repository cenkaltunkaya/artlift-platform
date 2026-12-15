import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Sayfanın üstündeki geri dönüş düğmesi: gerçek bir düğme gibi görünür, dokunması kolaydır. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="group mb-4 inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface ps-2 pe-3.5 text-sm font-medium text-ink shadow-xs transition-colors hover:border-brand/40 hover:text-brand-strong"
    >
      <span className="flex size-6 items-center justify-center rounded-md bg-canvas text-muted transition-colors group-hover:bg-brand-soft group-hover:text-brand">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
      </span>
      {children}
    </Link>
  );
}
