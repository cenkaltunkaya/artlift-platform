'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { OfflineWorker } from '@/components/offline-boot';
import { ApiError } from '@/lib/api';

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            // İnternet yokken de istek denenir: service worker telefondaki son bilinen yanıtı verir (sorgu "bekle"mez).
            networkMode: 'always',
            // Telefon çevrimdışıyken yeniden denemek yalnız bekletir (kuyruk ve şerit zaten devrede).
            retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && !(err instanceof ApiError && err.status === 0 && !navigator.onLine) && count < 2,
          },
          mutations: { networkMode: 'always' },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <OfflineWorker />
      {children}
      {/* Bildirimler alttaki sabit Kaydet çubuğunun (ve telefonda alt menünün) üstünde çıksın; düğmeyi kapatmasın. */}
      <Toaster position="bottom-right" richColors closeButton offset={{ bottom: 88 }} mobileOffset={{ bottom: 'calc(8.5rem + env(safe-area-inset-bottom))' }} />
    </QueryClientProvider>
  );
}
