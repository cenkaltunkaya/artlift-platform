import { LOGO_ART, LOGO_CABIN, LOGO_LIFT, LOGO_SUBTITLE, LOGO_VIEWBOX } from './art/logo-paths';

/**
 * Uygulama açılırken (oturum denetlenirken) gösterilen ekran (Cenk 25.12.2026: logo ve altında dolan çubuk yerine
 * asansör). "art" harfleri çizilip dolar, "lift" kutusu halatıyla aşağıdan yükselip kata yanaşır; bekleme sürerse
 * l-i-f-t harfleri kat düğmesi gibi sırayla yanar. Renkler temadan gelir: gündüz orijinal logo, koyu temada kırık beyaz.
 * Yalnız CSS ile oynar (globals.css "Açılış ekranı"); sayfa hazır olunca beklemeden kapanır. "Hareketi azalt" açıkken
 * logo durur ve yazı görünür.
 */
export function BootSplash({ label }: { label: string }) {
  return (
    <div data-testid="boot-splash" role="status" aria-busy="true" className="flex min-h-dvh flex-col items-center justify-center gap-6 overflow-hidden bg-canvas p-6">
      <svg role="img" aria-label="Artlift" viewBox={LOGO_VIEWBOX} className="boot-logo w-52 max-w-full overflow-visible sm:w-60">
        {/* Kılavuz ray ve halat: kabin yanaşınca silinir. */}
        <path aria-hidden d="M245-600V900M353-600V900" className="boot-rail" />
        {LOGO_ART.map((d, i) => (
          <path key={i} d={d} pathLength={1} className="boot-art" style={{ animationDelay: `${i * 90}ms` }} />
        ))}
        <g className="boot-cabin">
          <path aria-hidden d="M299 200V-900" className="boot-rope" />
          <path d={LOGO_CABIN} className="boot-box" />
          {LOGO_LIFT.map((d, i) => (
            <path key={i} d={d} className="boot-letter" style={{ animationDelay: `${900 + i * 160}ms` }} />
          ))}
        </g>
        <path d={LOGO_SUBTITLE} className="boot-subtitle" />
      </svg>
      <span className="boot-label text-sm text-muted">{label}</span>
    </div>
  );
}
