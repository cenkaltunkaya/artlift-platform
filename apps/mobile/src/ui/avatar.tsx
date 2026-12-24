import { useEffect, useMemo, useState } from 'react';
import { Image, Platform, View, type ViewStyle } from 'react-native';
import { Text } from './text';
import { useApp } from '../app-state';
import { API_URL } from '../config';
import { absolutePhotoUrl, avatarFor, type AvatarPerson, type AvatarUser } from '../lib/avatar';
import { useColors } from './theme';

export type { AvatarPerson, AvatarUser } from '../lib/avatar';

/** Boyutlar web'deki Avatar'la aynı (sm 32, md 36, lg 40, xl 56, 2xl 80 px). */
const SIZES = { sm: 32, md: 36, lg: 40, xl: 56, '2xl': 80 } as const;
export type AvatarSize = keyof typeof SIZES;

/**
 * Web önizlemesinde (react-native-web) `Image` başlık gönderemez: fotoğraf giriş başlığıyla indirilir, sayfa içi
 * adresle gösterilir. Telefonda gerekmez (yerel `Image` başlıkları kendisi gönderir ve önbelleğe alır).
 */
function useWebBlobUrl(url: string | null, headers: Record<string, string>, attempt: number): { uri: string | null; failed: boolean } {
  const [state, setState] = useState<{ uri: string | null; failed: boolean }>({ uri: null, failed: false });
  const auth = headers.authorization ?? '';
  useEffect(() => {
    if (Platform.OS !== 'web' || !url) return;
    let alive = true;
    let made: string | null = null;
    setState({ uri: null, failed: false });
    fetch(url, { headers })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        made = URL.createObjectURL(await r.blob());
        if (alive) setState({ uri: made, failed: false });
      })
      .catch(() => alive && setState({ uri: null, failed: true }));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, auth, attempt]);
  return state;
}

/**
 * Kişinin yuvarlak resmi (23.12.2026, web `components/ui/avatar.tsx` ile aynı): profil fotoğrafı varsa o, yoksa baş
 * harfler. Personel ve kendi fotoğrafı `?v=` sürüm adresiyle, müşteri ekranlarında personelinki sunucunun verdiği imzalı
 * adresle açılır; ikisi de giriş başlığı ister. Açılamazsa (süresi dolmuş giriş) bir kez giriş yenilenip denenir, yine
 * olmazsa baş harfler görünür. Adın yanında kullanıldığı için ekran okuyucuya ayrıca okunmaz.
 */
export function Avatar({ user, size = 'sm', tone = 'soft', style, testID }: { user: AvatarUser | AvatarPerson; size?: AvatarSize; tone?: 'soft' | 'brand'; style?: ViewStyle; testID?: string }) {
  const { services } = useApp();
  const c = useColors();
  const { initials, path } = avatarFor(user);
  const url = absolutePhotoUrl(path, API_URL);
  const [attempt, setAttempt] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  // Aynı başlık nesnesi: her çizimde yeni nesne resmi yeniden yükletmesin.
  const headerKey = JSON.stringify(services.api.imageHeaders());
  const headers = useMemo(() => JSON.parse(headerKey) as Record<string, string>, [headerKey]);
  const web = useWebBlobUrl(url, headers, attempt);
  const px = SIZES[size];

  const onFail = () => {
    if (!url) return;
    if (attempt === 0) {
      // Erişim belgesi süresi dolmuş olabilir: tek uçuşlu yenileme, sonra bir kez daha.
      void services.api.refresh().finally(() => setAttempt(1));
      return;
    }
    setFailedUrl(url);
  };
  useEffect(() => {
    if (web.failed) onFail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [web.failed]);
  useEffect(() => {
    setAttempt(0);
    setFailedUrl(null);
  }, [url]);

  const source = !url || failedUrl === url ? null : Platform.OS === 'web' ? (web.uri ? { uri: web.uri } : null) : { uri: url, headers, cache: 'default' as const };
  const bg = tone === 'brand' ? c.brand : c.brandSoft;
  const fg = tone === 'brand' ? c.onBrand : c.brandStrong;
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: px, height: px, borderRadius: px / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, style]}
    >
      {source ? (
        <Image key={`${url}#${attempt}`} source={source} onError={onFail} style={{ width: px, height: px }} resizeMode="cover" testID={testID ? `${testID}-photo` : 'avatar-photo'} />
      ) : (
        <Text style={{ color: fg, fontWeight: '600', fontSize: Math.round(px * 0.36) }}>{initials}</Text>
      )}
    </View>
  );
}
