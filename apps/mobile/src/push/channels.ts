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
    if (/^https?:\/\//.test(url)) {
      const u = new URL(url);
      path = `${u.pathname}${u.search}`;
    }
  } catch {
    return null;
  }
  // 22.12.2026: Mesajlar adresi sorgu taşır (?announcement= / ?conversation=); uygulama rotasına aynen geçer.
  const [bare, query] = path.split('?') as [string, string | undefined];
  path = bare.replace(/\/+$/, '') || '/';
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
    // Müşteri arıza/bakım bildirimi: uygulamada ayrı ekranı yok → Asansörlerim (arıza durumu orada görünür).
    [new RegExp(`^/portal/(faults|maintenance)/${id}$`), () => '/portal'],
    // 22.12.2026: ödeme hatırlatması / makbuz → Hesabım (bakiye ve son hareketler).
    [/^\/portal\/account$/, () => '/portal/account'],
    // 24.12.2026 denetim (mobil-18): teklif / acil parça onayı uygulamanın içinde.
    [new RegExp(`^/portal/quotes/${id}$`), (m) => `/portal/quotes/${m[1]}`],
    [/^\/portal\/quotes$/, () => '/portal/quotes'],
    // mobil-18: görevli / sakin kayıt onayı da uygulamada.
    [/^\/portal\/approvals$/, () => '/portal/approvals'],
    // Konuşma yanıtı doğrudan konuşma ekranını açar; duyuru ?announcement= ile Mesajlar sekmesinde vurgulanır.
    [/^\/portal\/messages$/, () => {
      const conv = new URLSearchParams(query ?? '').get('conversation');
      return conv && /^[0-9a-f-]{36}$/.test(conv) ? `/portal/messages/${conv}` : `/portal/messages${query ? `?${query}` : ''}`;
    }],
    [new RegExp(`^/portal/messages/${id}$`), (m) => `/portal/messages/${m[1]}`],
    [/^\/portal$/, () => '/portal'],
    [/^\/q\/([^/]+)$/, (m) => `/q/${m[1]}`],
  ];
  for (const [re, to] of rules) {
    const m = path.match(re);
    if (m) {
      const route = to(m);
      // Başka tarafın ekranı açılmaz (müşteri teknisyen ekranına gitmesin): müşteri kendi ana sayfasına döner.
      if (route && side && !route.startsWith(`/${side}`) && !route.startsWith('/q/')) return side === 'portal' ? '/portal' : null;
      return route;
    }
  }
  return null;
}

export type NotificationLike = { type: string; data?: Record<string, string | number | boolean> | null };
export type NotificationTarget = { app: string } | { web: string } | null;

/**
 * Zildeki bildirime dokununca açılacak yer (web zilindeki kuralın sade hâli). Müşteri bildirimleri sunucunun verdiği
 * portal adresini (`data.url`) kullanır; firma ekranlarına (teklif, saha arızası) asla gitmez — kullanıcı denemesi
 * 18.12.2026: müşteri "Bu sayfayı görme yetkiniz yok" sayfasına düşüyordu.
 */
export function notificationTarget(n: NotificationLike, side: 'field' | 'office' | 'portal' | null, can: (p: string) => boolean): NotificationTarget {
  const d = n.data ?? {};
  const url = typeof d.url === 'string' ? d.url : null;
  if (side === 'portal') {
    const href = url && url.startsWith('/portal') ? url : n.type === 'portal.pending' ? '/portal/approvals' : '/portal';
    // Uygulamada karşılığı olmayan portal sayfası (teklif/parça onayı, iş emri, cari) web'in portal sayfasında açılır.
    const inApp = appRouteForUrl(href, side);
    return inApp ? { app: inApp } : { web: href };
  }
  let href: string | null = null;
  if (typeof d.partRequestId === 'string' && can('quote.create') && n.type !== 'fault.parts_approved' && n.type !== 'fault.parts_rejected') href = `/part-requests/${d.partRequestId}`;
  else if (typeof d.workOrderId === 'string') href = can('workorder.read') ? `/work-orders/${d.workOrderId}` : `/field/work-orders/${d.workOrderId}`;
  else if (typeof d.faultId === 'string') href = can('fault.read') ? `/faults/${d.faultId}` : `/field/faults/${d.faultId}`;
  else if (typeof d.quoteId === 'string') href = `/quotes/${d.quoteId}`;
  else if (url) href = url;
  if (!href) return null;
  const inApp = appRouteForUrl(href, side);
  return inApp ? { app: inApp } : { web: href };
}
