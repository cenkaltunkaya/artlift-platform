'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { ApiError } from '@/lib/api';

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      {children}
      {/* Bildirimler alttaki sabit Kaydet çubuğunun (ve telefonda alt menünün) üstünde çıksın; düğmeyi kapatmasın. */}
      <Toaster position="bottom-right" richColors closeButton offset={{ bottom: 88 }} mobileOffset={{ bottom: 'calc(8.5rem + env(safe-area-inset-bottom))' }} />
    </QueryClientProvider>
  );
}
