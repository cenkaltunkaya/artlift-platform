'use client';
import { useEffect } from 'react';

/**
 * Kök çerçevenin kendisi çöktüğünde (çeviri sağlayıcısı dahil hiçbir şey yokken) gösterilen son çare ekranı.
 * Metinler yine çeviri dosyalarından gelir: derlemede next.config.ts yalnız bu birkaç satırı ortam değişkenine koyar.
 */
type Texts = Record<'crashTitle' | 'crashText' | 'crashRetry' | 'crashHome', string>;
const TEXTS = JSON.parse(process.env.NEXT_PUBLIC_CRASH_TEXTS ?? '{}') as Record<string, Texts>;

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  // Kök çerçeve yokken dil: kullanıcının seçtiği (çerez) → tarayıcı dili → Türkçe (i18n/request.ts ile aynı sıra).
  const cookie = typeof document !== 'undefined' ? /(?:^|; )locale=(\w+)/.exec(document.cookie)?.[1] : undefined;
  const browser = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2).toLowerCase() : 'tr';
  const lang = (cookie ?? browser) === 'en' ? 'en' : 'tr';
  const t = TEXTS[lang] ?? TEXTS.tr;
  const button = { minHeight: 44, padding: '0 18px', borderRadius: 10, border: '1px solid #d0d5dd', background: '#fff', color: '#231f20', fontSize: 15, fontWeight: 600, cursor: 'pointer' } as const;
  return (
    <html lang={lang}>
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#f6f7f9', color: '#231f20' }}>
        <main role="alert" style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, margin: 0 }}>{t?.crashTitle}</h1>
          <p style={{ maxWidth: 380, color: '#667085', fontSize: 14 }}>{t?.crashText}</p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', marginTop: 12 }}>
            <button type="button" style={{ ...button, background: '#231f20', color: '#fff', borderColor: '#231f20' }} onClick={reset}>
              {t?.crashRetry}
            </button>
            <button type="button" style={button} onClick={() => window.location.assign('/')}>
              {t?.crashHome}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
