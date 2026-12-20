'use client';
import { useQuery } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { use, useEffect } from 'react';
import { lookupMaterial } from '@/components/stock/scan-dialog';
import { LinkButton } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/misc';
import { ApiError } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

/**
 * Malzeme raf etiketindeki QR'ın açtığı adres: telefonun kendi kamerasıyla okutulunca malzeme kartına gider.
 * Giriş yapılmamışsa panel önce giriş ekranına, sonra buraya döner.
 */
export default function MaterialQrPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const t = useTranslations('stock.scan');
  const router = useRouter();
  const errorText = useErrorText();
  const m = useQuery({ queryKey: ['material-by-code', code], queryFn: () => lookupMaterial(decodeURIComponent(code)), retry: false });
  useEffect(() => {
    if (m.data) router.replace(`/stock/materials/${m.data.id}`);
  }, [m.data, router]);
  if (m.isError)
    return (
      <EmptyState
        icon={<QrCode />}
        title={m.error instanceof ApiError && m.error.status === 404 ? t('notFound', { code: decodeURIComponent(code) }) : errorText(m.error)}
        action={
          <LinkButton href="/stock/materials" variant="secondary">
            {t('toList')}
          </LinkButton>
        }
      />
    );
  return <Skeleton className="h-40" />;
}
