import type { MetadataRoute } from 'next';

/**
 * Ana ekrana eklenebilen uygulama bilgisi. iPhone'da anlık bildirim yalnızca ana ekrana eklenmiş uygulamada
 * çalışır (iOS 16.4+); bu yüzden `display: standalone` gereklidir.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Artlift',
    short_name: 'Artlift',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#231F20',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
