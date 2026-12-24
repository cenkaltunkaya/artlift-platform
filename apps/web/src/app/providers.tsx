'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { DocumentTitle } from '@/components/document-title';
import { OfflineWorker } from '@/components/offline-boot';
import { SessionExpiredDialog } from '@/components/session-expired';
import { ApiError, WRITE_EVENT } from '@/lib/api';

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            // Aynı sorguyu aynı anda isteyen iki kutu (üst şerit + sayfa) sunucuya iki kez gitmesin (hiz-erisilebilirlik-05).
            staleTime: 2000,
            // İnternet yokken de istek denenir: service worker telefondaki son bilinen yanıtı verir (sorgu "bekle"mez).
            networkMode: 'always',
            // Telefon çevrimdışıyken yeniden denemek yalnız bekletir (kuyruk ve şerit zaten devrede).
            retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && !(err instanceof ApiError && err.status === 0 && !navigator.onLine) && count < 2,
          },
          mutations: { networkMode: 'always' },
        },
      }),
  );
  // Kayıt açma/kapama gibi her yazmadan sonra ana sayfa kutuları bayat sayılır (denetim 24.12, web-kod-09):
  // ana sayfaya dönüldüğünde sayılar 1 dakika beklemeden tazelenir. Açık değillerse istek gitmez.
  useEffect(() => {
    const stale = () => void qc.invalidateQueries({ queryKey: ['dashboard'] });
    window.addEventListener(WRITE_EVENT, stale);
    return () => window.removeEventListener(WRITE_EVENT, stale);
  }, [qc]);
  return (
    <QueryClientProvider client={qc}>
      <OfflineWorker />
      <DocumentTitle />
      <SessionExpiredDialog />
      {children}
      {/* Bildirimler alttaki sabit Kaydet çubuğunun (ve telefonda alt menünün) üstünde çıksın; düğmeyi kapatmasın. */}
      <Toaster position="bottom-right" richColors closeButton offset={{ bottom: 88 }} mobileOffset={{ bottom: 'calc(8.5rem + env(safe-area-inset-bottom))' }} />
    </QueryClientProvider>
  );
}
