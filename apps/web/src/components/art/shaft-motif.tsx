import { cn } from '@/lib/cn';

/**
 * Asansör kuyusu motifi (denetim 24.12.2026, gorsel-05): kılavuz raylar, kat çizgileri, kabin ve karşı ağırlık.
 * Koyu marka yüzeylerinde (giriş bandı, açılış ekranı) süs olarak kullanılır; çizgi kalınlığı ve köşe dili boş durum
 * çizimiyle (kabin kapısı) aynıdır. Renk `currentColor`dan gelir; vurgu firma rengidir. Ekran okuyucudan gizlidir.
 */
export function ShaftMotif({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 160 240" fill="none" preserveAspectRatio="xMidYMid slice" className={cn('pointer-events-none', className)}>
      {/* Kılavuz raylar */}
      <path d="M36 0v240M124 0v240" stroke="currentColor" strokeOpacity=".14" strokeWidth="2" />
      {/* Kat çizgileri */}
      <path d="M20 44h16M20 108h16M20 172h16M20 236h16" stroke="currentColor" strokeOpacity=".22" strokeWidth="2" strokeLinecap="round" />
      {/* Halatlar */}
      <path d="M80 0v92" stroke="currentColor" strokeOpacity=".22" strokeWidth="2" />
      <path d="M142 0v34" stroke="currentColor" strokeOpacity=".14" strokeWidth="2" />
      {/* Karşı ağırlık */}
      <rect x="134" y="34" width="16" height="40" rx="3" stroke="currentColor" strokeOpacity=".22" strokeWidth="2" />
      <path d="M138 46h8M138 54h8M138 62h8" stroke="currentColor" strokeOpacity=".14" strokeWidth="2" strokeLinecap="round" />
      {/* Kabin: çerçeve, iki kanatlı kapı, üstte kat göstergesi */}
      <rect x="48" y="92" width="64" height="80" rx="8" fill="currentColor" fillOpacity=".05" stroke="currentColor" strokeOpacity=".4" strokeWidth="2" />
      <path d="M80 112v60" stroke="currentColor" strokeOpacity=".4" strokeWidth="2" />
      <path d="M58 112h44" stroke="currentColor" strokeOpacity=".22" strokeWidth="2" strokeLinecap="round" />
      <rect x="70" y="98" width="20" height="8" rx="4" className="fill-brand" />
      {/* Bu kat: firma renginde kat işareti */}
      <path d="M20 172h16" className="stroke-brand" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="172" r="3" className="fill-brand" />
      <circle cx="12" cy="108" r="3" fill="currentColor" fillOpacity=".22" />
      <circle cx="12" cy="44" r="3" fill="currentColor" fillOpacity=".22" />
    </svg>
  );
}
