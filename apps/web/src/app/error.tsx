'use client';
import { ErrorScreen } from '@/components/error-screen';

/** Giriş, QR, anket gibi panel dışı sayfalarda (ve panel kabuğunun kendisinde) beklenmedik hata. */
export default function RootError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen {...props} full />;
}
