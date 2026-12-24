'use client';
import { Phone } from 'lucide-react';
import { useBranding } from '@/components/auth-shell';
import { cn } from '@/lib/cn';

/**
 * Açık (oturumsuz) sayfaların ortak alt bilgisi: firma adı, dokununca arayan telefon ve adres (ekran-portal-19).
 * Bilgiler Ayarlar > Firma bilgileri'nden gelir; telefon da adres de boşsa hiçbir şey gösterilmez.
 */
export function CompanyFooter({ className }: { className?: string }) {
  const { data: b } = useBranding();
  if (!b || (!b.phone && !b.address)) return null;
  return (
    <footer data-testid="company-footer" className={cn('flex flex-col items-center gap-1 text-center text-sm text-muted print:hidden', className)}>
      <p className="font-medium text-ink">{b.name}</p>
      {b.phone && (
        <a href={`tel:${b.phone.replace(/\s+/g, '')}`} className="inline-flex h-11 items-center gap-2 rounded-lg px-2 font-medium text-brand focus-visible:outline-2 focus-visible:outline-brand">
          <Phone className="size-4" aria-hidden />
          <span dir="ltr">{b.phone}</span>
        </a>
      )}
      {b.address && <p className="text-pretty">{b.address}</p>}
    </footer>
  );
}
