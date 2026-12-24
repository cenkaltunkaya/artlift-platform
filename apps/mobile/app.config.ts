/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Artlift mobil uygulama ayarı (mimari "Aşama 14" M.1, M.7, M.12).
 * - Gizli değer YOK: APNs/FCM/imza anahtarları EAS'ta tutulur. Buradaki ortam değişkenleri gizli değildir.
 * - Uygulama kimliği `tr.com.artlift.app` mağaza kaydından sonra değiştirilemez.
 * - İzin metinleri çeviri dosyasından (`mobile.permissions.*`) gelir; iOS'ta tr/en yerelleştirilir.
 */

const APP_ID = 'tr.com.artlift.app';
const VARIANT = process.env.APP_VARIANT ?? 'development';
const PROJECT_ID = process.env.EAS_PROJECT_ID || undefined;
/** Uygulama bağlantıları (universal/app links) için alan adları; virgülle ayrılır. */
const LINK_DOMAINS = (process.env.MOBILE_LINK_DOMAINS ?? 'panel.artlift.com.tr')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
/** Apple "kritik uyarı" izni onaylanmadan bu yetki eklenirse derleme imzalanamaz; onaydan sonra 1 yapılır. */
const IOS_CRITICAL_ALERTS = process.env.IOS_CRITICAL_ALERTS === '1';

type Messages = { mobile: { appName: string; permissions: Record<string, string> } };
const messages = (locale: 'tr' | 'en'): Messages =>
  JSON.parse(
    readFileSync(join(__dirname, '..', '..', 'packages', 'i18n', 'messages', `${locale}.json`), 'utf8'),
  ) as Messages;
const tr = messages('tr');
const en = messages('en');

const iosStrings = (m: Messages) => ({
  CFBundleDisplayName: m.mobile.appName,
  NSCameraUsageDescription: m.mobile.permissions.camera,
  NSLocationWhenInUseUsageDescription: m.mobile.permissions.location,
  NSFaceIDUsageDescription: m.mobile.permissions.faceId,
});

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: VARIANT === 'production' ? tr.mobile.appName : `${tr.mobile.appName} (${VARIANT})`,
  slug: 'artlift',
  scheme: 'artlift',
  version: '1.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  runtimeVersion: { policy: 'fingerprint' },
  ...(PROJECT_ID
    ? { updates: { url: `https://u.expo.dev/${PROJECT_ID}`, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0 } }
    : {}),
  locales: { tr: iosStrings(tr), en: iosStrings(en) },
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    associatedDomains: LINK_DOMAINS.map((d) => `applinks:${d}`),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      CFBundleAllowMixedLocalizations: true,
      UIBackgroundModes: ['remote-notification', 'fetch', 'processing'],
    },
    entitlements: IOS_CRITICAL_ALERTS
      ? { 'com.apple.developer.usernotifications.critical-alerts': true }
      : {},
  },
  android: {
    package: APP_ID,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#3e6cbd' },
    // Denetim guvenlik-27: çevrimdışı kopya (müşteri/iş bilgisi) Android'in otomatik Google yedeğine girmesin,
    // telefon değişince başka cihaza taşınmasın. Oturum anahtarı zaten güvenli depoda (SecureStore).
    allowBackup: false,
    // Yalnız gereken izinler: arka planda konum ve galeri izni İSTENMEZ (B.6).
    permissions: [
      'android.permission.CAMERA',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.ACCESS_NOTIFICATION_POLICY',
    ],
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.RECORD_AUDIO',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: LINK_DOMAINS.flatMap((host) =>
          ['/q/', '/f/', '/field/', '/portal/'].map((pathPrefix) => ({ scheme: 'https', host, pathPrefix })),
        ),
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  web: { bundler: 'metro', output: 'single' },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 180, resizeMode: 'contain', backgroundColor: '#231f20' }],
    ['expo-secure-store', { faceIDPermission: tr.mobile.permissions.faceId }],
    'expo-sqlite',
    'expo-localization',
    'expo-status-bar',
    'expo-web-browser',
    'expo-background-task',
    [
      'expo-camera',
      { cameraPermission: tr.mobile.permissions.camera, recordAudioAndroid: false, microphonePermission: false },
    ],
    ['expo-image-picker', { cameraPermission: tr.mobile.permissions.camera, photosPermission: false, microphonePermission: false }],
    [
      'expo-location',
      {
        locationWhenInUsePermission: tr.mobile.permissions.location,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    ['expo-local-authentication', { faceIDPermission: tr.mobile.permissions.faceId }],
    ['expo-notifications', { icon: './assets/notification-icon.png', color: '#3e6cbd', defaultChannel: 'my_work', enableBackgroundRemoteNotifications: true }],
  ],
  experiments: { typedRoutes: false },
  extra: {
    variant: VARIANT,
    ...(PROJECT_ID ? { eas: { projectId: PROJECT_ID } } : {}),
  },
});
