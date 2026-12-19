import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from './misc';

/** Büyük dokunma alanlı bağlantı kutusu (Benim işlerim, Ayarlar içindeki bölümler). */
export function LinkTile({ href, icon, title, text, badge }: { href: string; icon: ReactNode; title: string; text?: ReactNode; badge?: ReactNode }) {
  return (
    <Link href={href} className="group">
      <Card className="flex min-h-18 items-center gap-3 p-4 transition-colors group-hover:border-brand/40">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand [&>svg]:size-5">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-semibold">
            {title}
            {badge}
          </span>
          {text && <span className="block text-[13px] text-muted">{text}</span>}
        </span>
        <ChevronRight className="size-5 text-muted rtl:rotate-180" aria-hidden />
      </Card>
    </Link>
  );
}
