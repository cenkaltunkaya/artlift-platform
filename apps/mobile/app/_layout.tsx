import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import { router, Stack, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { AppProvider, useApp } from '../src/app-state';
import type { Side } from '../src/auth/session';
import { openWeb } from '../src/components/web-link';
import { I18nProvider } from '../src/i18n';
import { kv, KV } from '../src/lib/kv';
import { appRouteForUrl } from '../src/push/channels';
import { Button, H1, Loading, P } from '../src/ui/kit';
import { T, useColors } from '../src/ui/theme';

/** Güncelleme ekranındayken bile açılabilen yollar (bekleyen kayıtlar gönderilebilsin). */
const ALLOWED_WHEN_OUTDATED = new Set(['update', 'outbox']);

function Gate() {
  const { session, update } = useApp();
  const segments = useSegments() as string[];
  const first = segments[0] ?? '';
  const last = segments[segments.length - 1] ?? '';

  useEffect(() => {
    if (session.status === 'loading') return;
    if (update && !ALLOWED_WHEN_OUTDATED.has(last)) {
      router.replace('/update');
      return;
    }
    if (session.status === 'signedOut') {
      if (first !== 'login') router.replace('/login');
      return;
    }
    if (!session.side) {
      if (first !== 'choose-side') router.replace('/choose-side');
      return;
    }
    const allowedRoots = new Set([session.side, 'account', 'q', 'update', 'choose-side']);
    if (!allowedRoots.has(first)) router.replace(`/${session.side}` as never);
  }, [session, update, first, last]);

  // Bildirime dokunulunca ilgili ekran (uygulamada yoksa web). Web ön izlemesinde bildirim modülü yok.
  const side = session.status === 'signedIn' ? session.side : null;
  return Platform.OS === 'web' || !side ? null : <NotificationRouter side={side} />;
}

function NotificationRouter({ side }: { side: Side }) {
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!lastResponse) return;
    const id = lastResponse.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const url = (lastResponse.notification.request.content.data as { url?: string } | undefined)?.url;
    const to = appRouteForUrl(url, side);
    if (to) router.push(to as never);
    else if (url) void openWeb(url);
  }, [lastResponse, side]);

  return null;
}

/** Yüz/parmak izi kilidi (isteğe bağlı): açılışta ve 5 dk'dan uzun arka planda kaldıktan sonra. */
function BiometricLock() {
  const { session } = useApp();
  const t = useTranslations('mobile.auth');
  const c = useColors();
  const [locked, setLocked] = useState(false);
  const bgAt = useRef<number | null>(null);
  const signedIn = session.status === 'signedIn';

  const unlock = async () => {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: t('unlockPrompt') });
    if (r.success) setLocked(false);
  };

  useEffect(() => {
    if (!signedIn || Platform.OS === 'web') return;
    void kv.get(KV.biometric).then((v) => {
      if (v === '1') {
        setLocked(true);
        void unlock();
      }
    });
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') bgAt.current = Date.now();
      if (st === 'active' && bgAt.current && Date.now() - bgAt.current > 5 * 60_000)
        void kv.get(KV.biometric).then((v) => {
          if (v === '1') {
            setLocked(true);
            void unlock();
          }
        });
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  if (!locked || !signedIn) return null;
  return (
    <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, backgroundColor: c.night, alignItems: 'center', justifyContent: 'center', gap: T.space.lg, padding: T.space.xl }}>
      <H1>{t('locked')}</H1>
      <Button title={t('unlock')} onPress={() => void unlock()} />
      <P muted> </P>
    </View>
  );
}

function Shell() {
  const c = useColors();
  return (
    <>
      <StatusBar style="auto" />
      <Gate />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.night },
          headerTintColor: '#ffffff',
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: c.canvas },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="update" options={{ headerShown: false }} />
        <Stack.Screen name="choose-side" options={{ headerShown: false }} />
        <Stack.Screen name="field" options={{ headerShown: false }} />
        <Stack.Screen name="office" options={{ headerShown: false }} />
        <Stack.Screen name="portal" options={{ headerShown: false }} />
      </Stack>
      <BiometricLock />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <AppProvider fallback={<Loading />}>
          <Shell />
        </AppProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
