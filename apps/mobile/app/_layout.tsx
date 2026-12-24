import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import { router, Stack, usePathname, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { AppProvider, useApp } from '../src/app-state';
import { deepLinkToKeep, gateRedirect, resumeDeepLink } from '../src/auth/gate';
import type { Side } from '../src/auth/session';
import { LocaleSync } from '../src/components/locale-sync';
import { PermissionPrompts } from '../src/components/permission-prompts';
import { openWeb } from '../src/components/web-link';
import { I18nProvider } from '../src/i18n';
import { kv, KV } from '../src/lib/kv';
// mobil-04: arka plan görevi modül yüklenirken tanımlanmalıdır (uygulama arka planda başlatıldığında da).
import '../src/offline/background-task';
import { appRouteForUrl } from '../src/push/channels';
import { Button, H1, Loading, P } from '../src/ui/kit';
import { T, useColors } from '../src/ui/theme';

function Gate() {
  const { session, update } = useApp();
  const segments = useSegments() as string[];
  const path = segments.join('/');
  const pathname = usePathname();
  // mobil-08: giriş yokken açılan QR bağlantısı saklanır; girişten sonra o asansöre devam edilir.
  const pendingLink = useRef<string | null>(null);

  // Nereye gidileceğine saf işlev karar verir (src/auth/gate.ts; birim testi yanında).
  useEffect(() => {
    const segs = path ? path.split('/') : [];
    const keep = deepLinkToKeep(session, pathname);
    if (keep) pendingLink.current = keep;
    const to = gateRedirect({ session, update: !!update, segments: segs });
    if (to) return router.replace(to as never);
    const resume = resumeDeepLink({ session, pending: pendingLink.current, segments: segs });
    if (resume) {
      pendingLink.current = null;
      router.push(resume as never);
    }
  }, [session, update, path, pathname]);

  // Bildirime dokunulunca ilgili ekran (uygulamada yoksa web). Web ön izlemesinde bildirim modülü yok.
  const side = session.status === 'signedIn' ? session.side : null;
  return Platform.OS === 'web' || !side ? null : <NotificationRouter side={side} />;
}

function NotificationRouter({ side }: { side: Side }) {
  const { syncNow } = useApp();
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!lastResponse) return;
    const id = lastResponse.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const url = (lastResponse.notification.request.content.data as { url?: string } | undefined)?.url;
    const to = appRouteForUrl(url, side);
    // mobil-02: bildirime dokununca işler de yenilenir (açılan arıza telefonda hazır olsun).
    void syncNow();
    if (to) router.push(to as never);
    else if (url) void openWeb(url);
  }, [lastResponse, side, syncNow]);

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
  const tc = useTranslations('mobile.common');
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
        {/* mobil-08: QR bağlantısı ekranı düzgün başlık alır ("q/[code]" yazmaz). */}
        <Stack.Screen name="q/[code]" options={{ title: tc('qrLinkTitle') }} />
      </Stack>
      <PermissionPrompts />
      <LocaleSync />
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
