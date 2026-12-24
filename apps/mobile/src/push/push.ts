import type { MobilePushStatus } from '@artlift/shared';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { EAS_PROJECT_ID } from '../config';
import { CHANNEL_SPECS } from './channels';

/**
 * Uygulama bildirimi: izin, Android kanalları, Expo + yerel token (mimari M.5).
 * Bildirim içeriği adsız/fiyatsızdır (sunucu kuralı); uygulama gelen `data.url`'i açar.
 */

export type PushInfo = {
  pushStatus: MobilePushStatus;
  pushToken: string | null;
  nativeToken: string | null;
  criticalAlerts: boolean;
  dndOverride: boolean;
};

const IMPORTANCE = {
  MAX: Notifications.AndroidImportance.MAX,
  HIGH: Notifications.AndroidImportance.HIGH,
  DEFAULT: Notifications.AndroidImportance.DEFAULT,
} as const;

/** Açılışta: ön plandaki bildirim de gösterilsin; Android kanalları kurulsun. */
export async function setupNotifications(channelName: (category: string) => string) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
  if (Platform.OS !== 'android') return;
  for (const c of CHANNEL_SPECS) {
    await Notifications.setNotificationChannelAsync(c.id, {
      name: channelName(c.category),
      importance: IMPORTANCE[c.importance],
      bypassDnd: c.bypassDnd,
      vibrationPattern: c.vibrationPattern,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      sound: 'default',
      enableVibrate: true,
      ...(c.alarm
        ? {
            audioAttributes: {
              usage: Notifications.AndroidAudioUsage.ALARM,
              contentType: Notifications.AndroidAudioContentType.SONIFICATION,
            },
          }
        : {}),
    });
  }
}

async function dndOverride(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const ch = await Notifications.getNotificationChannelAsync('urgent_faults');
    return !!ch?.bypassDnd;
  } catch {
    return false;
  }
}

/**
 * İzin durumunu okur; `ask` true ise (ilk açılış veya kullanıcı "aç"a bastı) izin ister. iOS'ta kritik uyarı da istenir
 * (Apple izni yoksa sistem yok sayar). Kritik uyarı yalnız personele (`staff`) sorulur: sunucu onu yalnız personele, mahsur
 * kalmada gönderir; müşteri (sakin, yönetici) hesaplarında istenmez.
 */
export async function pushInfo(ask: boolean, staff = true): Promise<PushInfo> {
  const none: PushInfo = { pushStatus: 'UNSUPPORTED', pushToken: null, nativeToken: null, criticalAlerts: false, dndOverride: false };
  if (Platform.OS === 'web' || !Device.isDevice) return none;
  let perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted' && perm.canAskAgain && ask) {
    perm = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true, allowCriticalAlerts: staff },
    });
  }
  const critical = Platform.OS === 'ios' && perm.ios?.allowsCriticalAlerts === true;
  if (perm.status !== 'granted')
    return { ...none, pushStatus: perm.canAskAgain && perm.status === 'undetermined' ? 'NOT_ASKED' : 'DENIED' };
  let pushToken: string | null = null;
  let nativeToken: string | null = null;
  try {
    nativeToken = String((await Notifications.getDevicePushTokenAsync()).data);
  } catch {
    // Google servisi olmayan Android (yeni Huawei): token alınamaz → UNSUPPORTED (sunucu acil SMS yedeği gönderir).
    return { ...none, pushStatus: 'UNSUPPORTED', criticalAlerts: critical };
  }
  try {
    pushToken = (await Notifications.getExpoPushTokenAsync(EAS_PROJECT_ID ? { projectId: EAS_PROJECT_ID } : {})).data;
  } catch {
    pushToken = null;
  }
  return {
    pushStatus: pushToken ? 'GRANTED' : 'UNSUPPORTED',
    pushToken,
    nativeToken,
    criticalAlerts: critical,
    dndOverride: await dndOverride(),
  };
}

/**
 * 24.12.2026 denetim (mobil-02): uygulama açıkken bildirim GELDİĞİ an haber verir (dokunulmasa da). Uygulama bu anda
 * işleri yeniler; yeni atanan arıza telefona 15 dakikalık turu beklemeden iner. Web ön izlemesinde bildirim yok.
 */
export function onNotificationReceived(cb: () => void): () => void {
  if (Platform.OS === 'web') return () => undefined;
  const sub = Notifications.addNotificationReceivedListener(() => cb());
  return () => sub.remove();
}

/** 12 saat hatırlatması: çekim olmasa da çalışan yerel bildirim (en eski bekleyen kayıttan 12 saat sonra, bir kez). */
const REMINDER_ID = 'outbox-reminder';
export async function scheduleOutboxReminder(at: Date | null, title: string, body: string) {
  if (Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(REMINDER_ID).catch(() => undefined);
  // Zamanı geçmişse hatırlatma zaten çalmıştır (veya kişi uygulamayı açtı): ikinci kez kurulmaz.
  if (!at || at.getTime() <= Date.now()) return;
  const when = at;
  await Notifications.scheduleNotificationAsync({
    identifier: REMINDER_ID,
    content: { title, body, data: { url: '/field/outbox' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: 'my_work' },
  });
}

/** mobil-16: uygulama simgesindeki sayı = okunmamış bildirim (docs/01 B.5). Bildirim okununca hemen güncellenir. */
export async function setAppBadge(unread: number) {
  if (Platform.OS === 'web') return;
  await Notifications.setBadgeCountAsync(Math.max(0, Math.min(999, Math.floor(unread)))).catch(() => undefined);
}

export async function clearLocalNotifications() {
  if (Platform.OS === 'web') return;
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => undefined);
  await Notifications.setBadgeCountAsync(0).catch(() => undefined);
}
