import { useFonts } from 'expo-font';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import { router, Stack, usePathname, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTranslations } from 'use-intl';
import { AppProvider, useApp } from '../src/app-state';
import { deepLinkToKeep, gateRedirect, resumeDeepLink } from '../src/auth/gate';
import { coverVisible, lockAfterRead, shouldRelock, type LockState } from '../src/auth/lock';
import type { Side } from '../src/auth/session';
import { LocaleSync } from '../src/components/locale-sync';
import { PermissionPrompts } from '../src/components/permission-prompts';
import { openWeb } from '../src/components/web-link';
import { I18nProvider } from '../src/i18n';
import { kv, KV } from '../src/lib/kv';
// mobil-04: arka plan görevi modül yüklenirken tanımlanmalıdır (uygulama arka planda başlatıldığında da).
import '../src/offline/background-task';
import { appRouteForUrl } from '../src/push/channels';
import { FONT, headerTitleStyle, setFontsReady } from '../src/ui/font';
import { Button, H1, Loading } from '../src/ui/kit';
import { T, useColors } from '../src/ui/theme';
import { applySavedScheme } from '../src/ui/use-scheme';

// mobil-27: saklı tema seçimi ilk çizimden önce uygulanır.
applySavedScheme();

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
    // mobil-26 (1): işlenen dokunuş silinir; çıkış yapıp yeniden girince aynı eski bildirimin ekranına gidilmez.
    try {
      Notifications.clearLastNotificationResponse();
    } catch {
      /* eski sürümde yoksa: `handled` aynı bildirimi bu oturumda yine de bir kez işler */
    }
  }, [lastResponse, side, syncNow]);

  return null;
}

/**
 * Yüz/parmak izi kilidi (isteğe bağlı): açılışta ve 5 dk'dan uzun arka planda kaldıktan sonra.
 * mobil-26 (4): ayar okunana kadar içerik örtülü durur (açılışta içerik bir an görünmezdi) ve örtü bir Modal'dır
 * (açık pencerelerin, takvimin, imza ekranının da üstünü kapatır).
 */
function BiometricLock() {
  const { session } = useApp();
  const t = useTranslations('mobile.auth');
  const c = useColors();
  const [state, setState] = useState<LockState>('checking');
  const bgAt = useRef<number | null>(null);
  const signedIn = session.status === 'signedIn';

  const unlock = async () => {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: t('unlockPrompt') });
    if (r.success) setState('open');
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!signedIn) {
      setState('checking');
      return;
    }
    const check = () =>
      kv
        .get(KV.biometric)
        .then((v) => {
          const next = lockAfterRead(v === '1');
          setState(next);
          if (next === 'locked') void unlock();
        })
        .catch(() => setState('open'));
    void check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') bgAt.current = Date.now();
      if (st === 'active' && shouldRelock(bgAt.current, Date.now())) {
        bgAt.current = null;
        void check();
      }
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  if (Platform.OS === 'web' || !coverVisible(state, signedIn)) return null;
  return (
    <Modal visible animationType="none" statusBarTranslucent onRequestClose={() => undefined} testID="biometric-lock">
      <View style={{ flex: 1, backgroundColor: c.night, alignItems: 'center', justifyContent: 'center', gap: T.space.lg, padding: T.space.xl }}>
        {state === 'locked' ? (
          <>
            <H1>{t('locked')}</H1>
            <Button title={t('unlock')} onPress={() => void unlock()} />
          </>
        ) : null}
      </View>
    </Modal>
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
          headerTitleStyle: headerTitleStyle(),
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
  // marka-10: yazı tipi uygulamanın içindedir (indirme yok); yüklenemezse telefonun yazı tipiyle açılır.
  const [fontsLoaded, fontsError] = useFonts({
    [FONT.regular]: require('../assets/fonts/IBMPlexSans-Regular.ttf'),
    [FONT.semibold]: require('../assets/fonts/IBMPlexSans-SemiBold.ttf'),
  });
  if (!fontsLoaded && !fontsError) return null;
  setFontsReady(fontsLoaded);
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
