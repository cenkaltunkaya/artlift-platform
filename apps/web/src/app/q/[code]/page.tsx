'use client';
import { useQuery } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, type CSSProperties } from 'react';
import { StoreLinks } from '@/components/app-download';
import { useBranding } from '@/components/auth-shell';
import { formatPhone } from '@/lib/format';

const H = { 'x-requested-with': 'artlift' };

/**
 * Oturum varsa gidilecek adresi döner; yoksa null (giriş sayfasına yönlendirmeden).
 * Teknisyen (bakım yapar, ofis listesini görmez) doğrudan bakım başlatmaya gider; diğerleri asansör kartına.
 */
async function staffLookup(code: string): Promise<string | null> {
  const me = await fetch('/api/v1/me', { credentials: 'include', headers: H });
  if (!me.ok) return null;
  const { isOwner, permissions, roles } = (await me.json()) as { isOwner: boolean; permissions: string[]; roles: { side: string }[] };
  // Müşteri tarafı kişi: kendi binasındaki asansörse portal sayfasına (arıza bildirimi orada).
  if (roles.length && roles.every((r) => r.side === 'CUSTOMER')) {
    const p = await fetch(`/api/v1/portal/by-code/${encodeURIComponent(code)}`, { credentials: 'include', headers: H });
    return p.ok ? `/portal/elevators/${((await p.json()) as { id: string }).id}` : null;
  }
  // Saha personeli (bakım yapan veya arıza üstlenen, ofis listesini görmeyen): QR ekranı önce sunucuya "bu asansörde ne
  // yapılmalı?" diye sorar (GET /maintenance/scan/:code); atanmış arıza varsa bakım yerine arızaya varış önerilir.
  const field = permissions.includes('maintenance.perform') || permissions.includes('fault.claim');
  if (!isOwner && field && !permissions.includes('maintenance.read')) {
    return `/field/scan?code=${encodeURIComponent(code)}`;
  }
  const r = await fetch(`/api/v1/elevators/by-code/${encodeURIComponent(code)}`, { credentials: 'include', headers: H });
  if (!r.ok) return null;
  return `/elevators/${((await r.json()) as { id: string }).id}`;
}

/**
 * QR etiketinin açtığı sayfa. Personel girişliyse doğrudan asansör kartına gider.
 * Değilse yalnızca bakım firmasının adı ve telefonu gösterilir (bina/müşteri bilgisi gösterilmez).
 * Arıza bildirimi formu müşteri portalı aşamasında buraya eklenecek.
 */
export default function QrPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const t = useTranslations('qr');
  const router = useRouter();
  const { data: brand } = useBranding();
  const staff = useQuery({ queryKey: ['qr-staff', code], queryFn: () => staffLookup(code), retry: false });
  const pub = useQuery({
    queryKey: ['qr-public', code],
    queryFn: async () => {
      const r = await fetch(`/api/v1/public/elevators/${encodeURIComponent(code)}`, { headers: H });
      if (!r.ok) return null;
      return (await r.json()) as { code: string; companyName: string; phone: string | null };
    },
    enabled: staff.isFetched && !staff.data,
    retry: false,
  });

  useEffect(() => {
    if (staff.data) router.replace(staff.data);
  }, [staff.data, router]);

  const style = brand ? ({ '--brand': brand.primaryColor } as CSSProperties) : undefined;
  const loading = staff.isLoading || staff.data || pub.isLoading;

  return (
    <main style={style} className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-canvas px-5 py-10 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={brand?.logoUrl ?? '/logo.svg'} alt={brand?.name ?? 'Artlift'} className="h-12 w-auto dark:h-14 dark:rounded-lg dark:bg-white dark:px-2 dark:py-1" />
      {loading ? (
        <span className="size-6 animate-spin rounded-full border-2 border-line border-t-brand" aria-busy="true" />
      ) : pub.data ? (
        <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <h1 className="text-xl font-semibold">{t('title', { code: pub.data.code })}</h1>
          <p className="mt-2 text-muted">{t('text', { company: pub.data.companyName })}</p>
          {pub.data.phone && (
            <a href={`tel:${pub.data.phone}`} className="mt-6 flex h-12 items-center justify-center gap-2 rounded-xl bg-brand font-medium text-white">
              <Phone className="size-5" aria-hidden />
              {t('call')} · <span className="ltr-nums">{formatPhone(pub.data.phone)}</span>
            </a>
          )}
        </div>
      ) : (
        <p className="text-muted">{t('notFound')}</p>
      )}
      {pub.data && (
        <Link href={`/register?elevator=${encodeURIComponent(code)}`} className="w-full max-w-sm rounded-xl border border-line bg-surface px-4 py-3 text-sm">
          <span className="block font-medium text-brand">{t('register')}</span>
          <span className="block text-muted">{t('registerText')}</span>
        </Link>
      )}
      {/* Aşama 14: uygulama yüklü değilse etiket web'de açılır; mağaza bağlantıları (tanımlıysa) */}
      {pub.data && (
        <div className="w-full max-w-sm">
          <StoreLinks withTitle />
        </div>
      )}
      <Link href={`/login?next=${encodeURIComponent(`/q/${code}`)}`} className="text-sm text-muted hover:text-ink">
        {t('login')}
      </Link>
    </main>
  );
}
