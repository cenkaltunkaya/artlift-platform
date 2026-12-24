import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { legalLinks } from './lib/legal-links';

/** Derleme ayarından gelen değerler (gizli değil; mimari M.12). */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const TENANT = process.env.EXPO_PUBLIC_TENANT ?? 'artlift';
export const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
export const PLATFORM: 'ios' | 'android' | 'web' = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
export const EAS_PROJECT_ID: string | undefined =
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? undefined;
/** mobil-23: uygulama içi gizlilik / destek sayfaları (herkese açık adresler; boşsa web adresinin altı). */
export const LEGAL = legalLinks({ privacy: process.env.EXPO_PUBLIC_PRIVACY_URL, support: process.env.EXPO_PUBLIC_SUPPORT_URL }, WEB_URL);
