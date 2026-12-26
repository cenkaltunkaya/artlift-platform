import { LOGO_ART, LOGO_CABIN, LOGO_LIFT, LOGO_SUBTITLE, LOGO_VIEWBOX } from './art/logo-paths';

/**
 * Uygulama açılırken (oturum denetlenirken) gösterilen ekran (Cenk 26.12.2026): logo ortada baştan bütün durur; "lift"
 * kutusu boş (beyaz) başlar, içine firma mavisi dalgalanarak dolar. Bekleme sürerse su hafifçe alçalıp yükselir. Koyu
 * temada aynı hareket kırık beyazla olur (logo kuralı: harfler kutuda boşluk).
 * Yalnız `transform` oynar ve oynayan öğeler HTML kutularıdır: tarayıcı bunları ekran kartında yürütür, sayfa yüklenirken
 * işlemci meşgulken de akıcı kalır (önceki çizim, SVG içinde oynadığı için telefonda takılıyordu).
 * Stil globals.css "Açılış ekranı"; sayfa hazır olunca beklemeden kapanır.
 */
const WAVE = 'M0 10 Q25 0 50 10 T100 10 T150 10 T200 10 V21 H0Z';

export function BootSplash({ label }: { label: string }) {
  return (
    <div data-testid="boot-splash" role="status" aria-busy="true" className="flex min-h-dvh flex-col items-center justify-center gap-6 overflow-hidden bg-canvas p-6">
      <div className="boot-logo relative w-56 max-w-full sm:w-64">
        {/* Kutunun içi: boş zemin ve yükselen su. */}
        <div aria-hidden className="boot-tank">
          <div className="boot-water">
            <svg viewBox="0 0 200 20" preserveAspectRatio="none" className="boot-wave boot-wave-back">
              <path d={WAVE} />
            </svg>
            <svg viewBox="0 0 200 20" preserveAspectRatio="none" className="boot-wave">
              <path d={WAVE} />
            </svg>
          </div>
        </div>
        <svg role="img" aria-label="Artlift" viewBox={LOGO_VIEWBOX} className="relative block w-full">
          {/* Suyun kutunun eğik kenarlarından taşan kısmını sayfa zeminiyle örter. */}
          <path aria-hidden fillRule="evenodd" d={`M222 194H376V292H222Z ${LOGO_CABIN}`} className="boot-cover" />
          <path d={LOGO_CABIN} className="boot-outline" />
          {LOGO_LIFT.map((d) => (
            <path key={d} d={d} className="boot-letter" />
          ))}
          {LOGO_ART.map((d) => (
            <path key={d} d={d} className="boot-ink" />
          ))}
          <path d={LOGO_SUBTITLE} className="boot-ink" />
        </svg>
      </div>
      <span className="boot-label text-sm text-muted">{label}</span>
    </div>
  );
}
