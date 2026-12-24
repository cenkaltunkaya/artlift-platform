'use client';
import { ErrorScreen } from '@/components/error-screen';

/** Panel sayfalarında beklenmedik hata: menü yerinde kalır, içerik alanında hata ekranı çıkar. */
export default function PanelError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen {...props} />;
}
