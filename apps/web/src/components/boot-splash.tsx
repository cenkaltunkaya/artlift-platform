/**
 * Uygulama açılırken (oturum denetlenirken) gösterilen ekran (denetim 24.12.2026, gorsel-06): boş gri sayfada küçük
 * bir çark yerine ortada logo ve altında ince ilerleme çizgisi. "Hareketi azalt" açıkken çizgi durur, yazı görünür.
 */
export function BootSplash({ label }: { label: string }) {
  return (
    <div data-testid="boot-splash" role="status" aria-busy="true" className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas p-6">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" alt="Artlift" width={128} height={56} className="h-14 w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-white.svg" alt="Artlift" width={128} height={56} className="hidden h-14 w-auto dark:block" />
      <span aria-hidden className="block h-1 w-36 overflow-hidden rounded-full bg-line">
        <span className="boot-line block h-full w-2/5 rounded-full bg-brand" />
      </span>
      <span className="boot-label text-sm text-muted">{label}</span>
    </div>
  );
}
