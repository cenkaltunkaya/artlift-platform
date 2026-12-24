import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { kv, KV } from '../lib/kv';
import { runBackgroundWork } from './background-run';

/**
 * mobil-04 — arka plan görevi (expo-background-task: iOS BGTaskScheduler, Android WorkManager). Uygulama kapalıyken ya da
 * arka plandayken işletim sistemi uygun gördüğünde (en sık ~15 dk; pil ve kullanım alışkanlığına göre seyrelir) bekleyen
 * kayıtlar gönderilir ve saha paketi tazelenir. Kesin zaman garantisi YOKTUR; iOS'ta kullanıcı uygulamayı elle
 * kapattıysa sistem görevi çalıştırmayabilir. Bu yüzden 12 saat hatırlatması ve ön plandaki gönderim aynen durur.
 * `defineTask` modül yüklenirken (kök düzen dosyasının içe aktarmasıyla) çağrılmalıdır.
 */
export const BACKGROUND_SEND_TASK = 'artlift-background-send';
/** Dakika; sistemin izin verdiği en kısa aralık 15 dk'dır. */
const MIN_INTERVAL_MIN = 15;

if (Platform.OS !== 'web') {
  TaskManager.defineTask(BACKGROUND_SEND_TASK, async () => {
    try {
      // Servis kabı görev içinde kurulur (uygulama ekranı açık olmayabilir); açık ise aynı kap kullanılır.
      const { initServices } = await import('../services');
      const s = await initServices();
      await runBackgroundWork({ hasSession: async () => !!(await kv.get(KV.refresh)), outbox: s.outbox, sync: s.sync });
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Giriş yapılınca görev kaydedilir (yinelenen kayıt zararsızdır). Sistem kısıtlıyorsa sessizce geçilir. */
export async function registerBackgroundSend(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
    await BackgroundTask.registerTaskAsync(BACKGROUND_SEND_TASK, { minimumInterval: MIN_INTERVAL_MIN });
  } catch {
    /* arka plan görevi bu cihazda yok: ön plandaki gönderim yeterli */
  }
}

/** Çıkışta / oturum silinince görev kaldırılır (giriş yokken boşuna uyanmasın). */
export async function unregisterBackgroundSend(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if (await TaskManager.isTaskRegisteredAsync(BACKGROUND_SEND_TASK)) await BackgroundTask.unregisterTaskAsync(BACKGROUND_SEND_TASK);
  } catch {
    /* yok say */
  }
}
