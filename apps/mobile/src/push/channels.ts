import { ANDROID_CHANNELS, type AndroidChannel, type NotificationCategory } from '@artlift/shared';

/**
 * Android bildirim kanalları (mimari M.5). Adlar `packages/shared` `ANDROID_CHANNELS` ile birebir; sunucu push'ta
 * `channelId`'yi `androidChannelFor(notificationCategory(type))` ile seçer. Kanal adları çeviriden
 * (`notificationCategories.<KATEGORİ>.title`) gelir.
 */
export type ChannelSpec = {
  id: AndroidChannel;
  category: NotificationCategory;
  importance: 'MAX' | 'HIGH' | 'DEFAULT';
  /** Rahatsız etme modunu aşar (kullanıcı bir kez izin verir). Yalnız acil kanallar. */
  bypassDnd: boolean;
  /** Ses alarm akışından çalar (sessiz modda da duyulsun). */
  alarm: boolean;
  vibrationPattern: number[];
};

const CATEGORY: Record<AndroidChannel, NotificationCategory> = {
  urgent_faults: 'URGENT_FAULTS',
  new_faults: 'NEW_FAULTS',
  my_work: 'MY_WORK',
  office_alerts: 'OFFICE_ALERTS',
  customer_updates: 'CUSTOMER_UPDATES',
  customer_urgent: 'CUSTOMER_URGENT',
};

export const CHANNEL_SPECS: ChannelSpec[] = ANDROID_CHANNELS.map((id) => ({
  id,
  category: CATEGORY[id],
  importance: id === 'urgent_faults' ? 'MAX' : id === 'new_faults' || id === 'customer_urgent' || id === 'my_work' ? 'HIGH' : 'DEFAULT',
  bypassDnd: id === 'urgent_faults',
  alarm: id === 'urgent_faults',
  vibrationPattern: id === 'urgent_faults' ? [0, 800, 400, 800, 400, 800] : [0, 250, 250, 250],
}));

/** Bildirimin `data.url` adresini uygulama içi rotaya çevirir; uygulamada karşılığı yoksa null (web'de açılır). */
export function appRouteForUrl(url: string | null | undefined, side: 'field' | 'office' | 'portal' | null): string | null {
  if (!url) return null;
  let path = url;
  try {
    if (/^https?:\/\//.test(url)) path = new URL(url).pathname;
  } catch {
    return null;
  }
  path = path.replace(/\/+$/, '') || '/';
  const id = '([0-9a-f-]{36})';
  const rules: [RegExp, (m: RegExpMatchArray) => string | null][] = [
    [new RegExp(`^/field/faults/${id}$`), (m) => `/field/faults/${m[1]}`],
    [new RegExp(`^/field/work-orders/${id}$`), (m) => `/field/work-orders/${m[1]}`],
    [new RegExp(`^/field/${id}$`), (m) => `/field/${m[1]}`],
    [/^\/field\/outbox$/, () => '/field/outbox'],
    [/^\/field(\/faults)?$/, () => '/field'],
    [new RegExp(`^/faults/${id}$`), (m) => (side === 'field' ? `/field/faults/${m[1]}` : side === 'office' ? `/office/faults/${m[1]}` : null)],
    [new RegExp(`^/part-requests/${id}$`), (m) => (side === 'office' ? `/office/part-requests/${m[1]}` : null)],
    [new RegExp(`^/portal/elevators/${id}$`), (m) => `/portal/elevators/${m[1]}`],
    [/^\/portal$/, () => '/portal'],
    [/^\/q\/([^/]+)$/, (m) => `/q/${m[1]}`],
  ];
  for (const [re, to] of rules) {
    const m = path.match(re);
    if (m) return to(m);
  }
  return null;
}
