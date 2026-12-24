import { Platform } from 'react-native';
import { ApiClient, type UpdateRequiredMeta } from './api/client';
import { SessionManager } from './auth/session';
import { API_URL, APP_VERSION, PLATFORM, TENANT } from './config';
import { installationId, unregisterDevice } from './device/device';
import { kv, KV } from './lib/kv';
import { LocationService } from './location/location';
import { MemoryDb } from './offline/memory-db';
import { MemoryFileStore } from './offline/memory-files';
import { Outbox } from './offline/outbox';
import { SealedDb } from './offline/sealed-db';
import { FieldSync } from './offline/sync';
import { ApiOutboxTransport, nativeAppendFile, type AppendFile } from './offline/transport';
import type { FileStore, LocalDb } from './offline/types';
import { clearLocalNotifications } from './push/push';

/**
 * Uygulamanın tek servis kabı: API istemcisi, yerel veritabanı, kuyruk, saha paketi, oturum ve konum.
 * Telefonda SQLite + dosya alanı; web ön izlemesinde (yalnız ekran görüntüsü/geliştirme için) bellek + localStorage.
 */
export type Services = {
  api: ApiClient;
  db: LocalDb;
  files: FileStore;
  outbox: Outbox;
  sync: FieldSync;
  session: SessionManager;
  location: LocationService;
};

type Listeners = {
  onUpdateRequired: (m: UpdateRequiredMeta) => void;
  onOutboxChange: () => void;
  onWiped: () => void;
};

let instance: Services | null = null;
const listeners: Listeners = { onUpdateRequired: () => undefined, onOutboxChange: () => undefined, onWiped: () => undefined };

export function setServiceListeners(l: Partial<Listeners>) {
  Object.assign(listeners, l);
}

export function services(): Services {
  if (!instance) throw new Error('services not initialised');
  return instance;
}

const webAppendFile: AppendFile = async (form, field, f) => {
  const blob = await (await fetch(f.uri)).blob();
  form.append(field, blob, f.name);
};

export async function initServices(): Promise<Services> {
  if (instance) return instance;
  const web = Platform.OS === 'web';
  let db: LocalDb;
  let files: FileStore;
  if (web) {
    db = new MemoryDb({
      load: () => globalThis.localStorage?.getItem('artlift.db') ?? null,
      save: (v) => globalThis.localStorage?.setItem('artlift.db', v),
    });
    files = new MemoryFileStore();
  } else {
    const [{ SqliteDb }, { ExpoFileStore }, { ExpoSealer }] = await Promise.all([import('./offline/sqlite-db'), import('./offline/files'), import('./offline/expo-sealer')]);
    const sqlite = await SqliteDb.open();
    // guvenlik-27: saha paketi (müşteri bilgileri) şifreli durur; eski şifresiz kopya ilk açılışta yerinde şifrelenir.
    const sealed = new SealedDb(sqlite, new ExpoSealer(kv));
    if (await sealed.migrate()) await sqlite.scrub().catch(() => undefined);
    db = sealed;
    files = new ExpoFileStore();
  }

  let session!: SessionManager;
  const api = new ApiClient({
    baseUrl: API_URL,
    tenant: TENANT,
    appVersion: APP_VERSION,
    platform: PLATFORM,
    tokens: { getRefresh: () => kv.get(KV.refresh), setRefresh: (t) => kv.set(KV.refresh, t) },
    onSessionWipe: () => session.wipe(),
    onSessionExpired: () => session.expired(),
    onUpdateRequired: (m) => listeners.onUpdateRequired(m),
  });
  const location = new LocationService(
    async (ms) => {
      if (web) return null;
      const { expoLiveLocation } = await import('./location/expo-location');
      return expoLiveLocation(ms);
    },
    undefined,
    // İlk konum kaydı penceresi: sürekli konum (web önizlemesinde tarayıcının konumu).
    async (onFix, onError) => {
      const m = await import('./location/expo-location');
      return (web ? m.browserWatchLocation : m.expoWatchLocation)(onFix, onError);
    },
  );
  const outbox = new Outbox({
    db,
    files,
    transport: new ApiOutboxTransport(api, web ? webAppendFile : nativeAppendFile, () => installationId()),
    onWipe: () => session.wipe(),
    onChange: () => listeners.onOutboxChange(),
  });
  session = new SessionManager({
    api,
    db,
    files,
    pendingCount: async () => (await outbox.pendingSummary()).count,
    unregisterDevice: () => unregisterDevice(api),
    onWiped: async () => {
      location.forget();
      await clearLocalNotifications();
      listeners.onWiped();
    },
  });
  instance = { api, db, files, outbox, sync: new FieldSync(api, db), session, location };
  return instance;
}
