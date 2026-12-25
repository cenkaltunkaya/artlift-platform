import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useId, type ReactNode } from 'react';

/** Ayar satırlarının ortak simge kutusu. */
export function SettingsIcon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4">
      {children}
    </span>
  );
}

/**
 * Sık satırlı ayar listesi (Cenk 25.12.2026: "hepsi tek tip, daha minimal, bir ekranda daha çok göreyim"). Tek çerçeve
 * içinde ince çizgiyle ayrılan satırlar; satırlar `SettingsLink`, `ThemeRow` ya da `compact` grubun `AccordionItem`'ı.
 */
export function SettingsList({ title, children }: { title?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={title ? id : undefined} className="has-[>div:empty]:hidden">
      {title && (
        <h2 id={id} className="mb-1.5 px-1 text-sm font-semibold text-muted">
          {title}
        </h2>
      )}
      <div className="divide-y divide-line rounded-xl border border-line bg-surface">{children}</div>
    </section>
  );
}

/** Başka sayfaya giden ayar satırı. */
export function SettingsLink({ href, icon, title }: { href: string; icon: ReactNode; title: string }) {
  return (
    <Link
      href={href}
      className="group flex min-h-11 items-center gap-3 px-3 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-4"
    >
      <SettingsIcon>{icon}</SettingsIcon>
      <span className="min-w-0 flex-1 text-base font-medium group-hover:text-brand">{title}</span>
      <ChevronRight className="size-5 shrink-0 text-muted rtl:rotate-180" aria-hidden />
    </Link>
  );
}
