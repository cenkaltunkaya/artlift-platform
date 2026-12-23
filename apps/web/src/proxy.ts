import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp } from '@/lib/csp';

/**
 * Güvenlik incelemesi madde 11: her sayfa isteğine yeni bir tek kullanımlık anahtar (nonce) ve İçerik Güvenlik
 * Politikası. Next.js anahtarı istek başlığındaki politikadan okuyup kendi betiklerine ekler; kök düzendeki görünüm
 * (tema) betiği `x-nonce` başlığından alır. Politika kuralları: `lib/csp.ts`.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    maps: Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY),
  });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export const config = {
  matcher: [
    {
      // API (/api, /f) ve durağan dosyalar hariç; /sw.js kendi politikasını next.config'ten alır.
      source: '/((?!api/|f/|_next/static|_next/image|favicon.ico|sw.js|icon|apple-touch-icon|badge-96|logo).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
