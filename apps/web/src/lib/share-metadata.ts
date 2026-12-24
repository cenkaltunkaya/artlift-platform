import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';

/** Müşterinin açtığı, dışarı paylaşılan sayfalar (common.share.*). */
export type SharePage = 'elevator' | 'survey' | 'document' | 'portal' | 'register' | 'unsubscribe' | 'deleteAccount';

async function origin() {
  const h = await headers();
  const host = (h.get('x-forwarded-host') ?? h.get('host') ?? '').split(',')[0]!.trim();
  const proto = (h.get('x-forwarded-proto') ?? 'http').split(',')[0]!.trim() === 'https' ? 'https' : 'http';
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? { host, url: `${proto}://${host}` } : null;
}

/** Firmanın adı (herkese açık bilgi). Sunucuya 1,5 saniyede ulaşılamazsa null: sayfa bekletilmez, başlık "Artlift" kalır. */
async function companyName(host: string | undefined): Promise<string | null> {
  try {
    const r = await fetch(`${process.env.SERVER_API_URL}/api/v1/public/branding`, {
      headers: { 'x-requested-with': 'artlift', ...(host ? { 'x-forwarded-host': host } : {}) },
      signal: AbortSignal.timeout(1500),
      next: { revalidate: 300 },
    });
    if (!r.ok) return null;
    const name = ((await r.json()) as { name?: unknown }).name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Paylaşım önizlemesi (denetim 24.12.2026, gorsel-17). Görselin tam adresi gerekir; alan adı isteğin kendisinden okunur
 * (ayrı ayar gerekmez). Görsel: public/logo-paylasim.png. `page` verilirse (müşteri sayfaları) başlık firma adıyla gelir:
 * "Artlift Asansör · Memnuniyet anketi". Kişiye ya da belgeye özel bilgi YAZILMAZ: önizlemeyi bağlantıyı gören herkes görür.
 */
export async function shareMetadata(page?: SharePage): Promise<Metadata> {
  const t = await getTranslations('common');
  const base = await origin();
  const company = page ? await companyName(base?.host) : null;
  const title = page ? `${company ?? 'Artlift'} · ${t(`share.${page}`)}` : 'Artlift';
  const image = { url: '/logo-paylasim.png', width: 1200, height: 630, alt: t('shareImageAlt') };
  return {
    ...(base ? { metadataBase: new URL(base.url) } : {}),
    ...(page ? { title: { absolute: title } } : {}),
    openGraph: { type: 'website', siteName: company ?? 'Artlift', title, description: t('shareDescription'), images: [image] },
    twitter: { card: 'summary_large_image', title, description: t('shareDescription'), images: [image] },
  };
}
