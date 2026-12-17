import type { MobileDeviceInput } from '@artlift/shared';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import type { ApiClient } from '../api/client';
import { APP_VERSION } from '../config';
import { kv, KV } from '../lib/kv';
import { newUuid } from '../lib/ids';
import type { PushInfo } from '../push/push';

/**
 * Cihaz kaydı ve nabız (mimari M.5): `PUT /mobile/devices/:installationId`. Açılışta, bildirim izni değişince ve her
 * bağlantıda (kuyruk boşalınca) gönderilir: bekleyen kayıt sayısı ofisin "Telefonlar" listesinde görünür.
 * Kurulum kimliği ilk açılışta üretilir ve oturum silinse de değişmez.
 */
let cachedId: string | null = null;

export async function installationId(): Promise<string> {
  if (cachedId) return cachedId;
  let id = await kv.get(KV.installationId);
  if (!id) {
    id = newUuid();
    await kv.set(KV.installationId, id);
  }
  cachedId = id;
  return id;
}

export function deviceBody(push: PushInfo, pending: { count: number; oldestAt: string | null }): MobileDeviceInput {
  return {
    platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
    appVersion: APP_VERSION,
    osVersion: `${Device.osName ?? Platform.OS} ${Device.osVersion ?? ''}`.trim().slice(0, 40),
    model: `${Device.manufacturer ?? ''} ${Device.modelName ?? ''}`.trim().slice(0, 80),
    pushToken: push.pushToken,
    nativeToken: push.nativeToken,
    pushStatus: push.pushStatus,
    criticalAlerts: push.criticalAlerts,
    dndOverride: push.dndOverride,
    pendingCount: pending.count,
    oldestPendingAt: pending.oldestAt,
  };
}

export async function heartbeat(api: ApiClient, push: PushInfo, pending: { count: number; oldestAt: string | null }) {
  if (Platform.OS === 'web') return;
  await api.put(`/mobile/devices/${await installationId()}`, deviceBody(push, pending));
}

export async function unregisterDevice(api: ApiClient) {
  if (Platform.OS === 'web') return;
  await api.post(`/mobile/devices/${await installationId()}/unregister`);
}
