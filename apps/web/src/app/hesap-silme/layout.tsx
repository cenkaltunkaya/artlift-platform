import type { ReactNode } from 'react';
import { shareMetadata } from '@/lib/share-metadata';

/** Bağlantı paylaşılınca başlık firma adıyla gelir (gorsel-17). */
export const generateMetadata = () => shareMetadata('deleteAccount');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
