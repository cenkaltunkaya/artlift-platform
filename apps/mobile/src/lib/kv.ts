import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Küçük kalıcı değerler. Telefonda cihazın güvenli deposu (Keychain / Keystore), `AFTER_FIRST_UNLOCK`: telefon bir kez
 * açıldıktan sonra arka planda gönderim yapılabilsin (mimari M.2). Web ön izlemesinde localStorage.
 */
const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
const web = Platform.OS === 'web';

export const kv = {
  async get(key: string): Promise<string | null> {
    if (web) return globalThis.localStorage?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key, OPTS);
  },
  async set(key: string, value: string | null): Promise<void> {
    if (web) {
      if (value === null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, value);
      return;
    }
    if (value === null) await SecureStore.deleteItemAsync(key, OPTS);
    else await SecureStore.setItemAsync(key, value, OPTS);
  },
};

export const KV = {
  refresh: 'artlift.refresh',
  installationId: 'artlift.installation',
  locale: 'artlift.locale',
  /** mobil-24: dil bu telefonda değişti, hesaba henüz yazılamadı ('1'). */
  localeDirty: 'artlift.localeDirty',
  biometric: 'artlift.biometric',
  colorScheme: 'artlift.colorScheme',
} as const;
