import type { FieldUnprocessedAction } from '@artlift/shared';

/**
 * Telefondaki gönderim kuyruğu satırı (mimari M.3). Sıra korunur: kayıtlar oluşturma sırasıyla (`seq`) tek tek gider.
 * Dosyalar `documentDirectory/outbox/<clientId>/` altında; gönderilince (veya ofise iletildikten sonra) silinir.
 */
export type OutboxStatus = 'PENDING' | 'SENDING' | 'SENT' | 'UNPROCESSED';

export type OutboxFile = {
  /** Çok parçalı gövdedeki alan adı (photos, signature, files). */
  field: string;
  uri: string;
  name: string;
  type: string;
};

export type OutboxItem = {
  clientId: string;
  seq: number;
  action: FieldUnprocessedAction;
  method: 'POST' | 'PUT' | 'PATCH';
  /** API yolu (taban yolsuz): /maintenance/<id>/complete */
  path: string;
  /** JSON gövde; çok parçalıysa "data" alanına yazılan nesne. */
  body: unknown;
  multipart: boolean;
  files: OutboxFile[];
  /** Ekranda görünen kısa ad (ör. "AL-00012 bakım"). */
  label: string;
  /** Bağlı kayıt (ekranlarda "gönderilmeyi bekliyor" rozeti için). */
  refType: 'MAINTENANCE' | 'FAULT' | 'WORK_ORDER' | 'INSPECTION' | 'ELEVATOR' | null;
  refId: string | null;
  createdAt: string;
  attempts: number;
  status: OutboxStatus;
  nextAttemptAt: string | null;
  lastErrorStatus: number | null;
  lastErrorCode: string | null;
  /** Sunucunun hata metni anahtarı (`errors.*`) ve parametreleri (ör. uzaklık): teknisyene anlaşılır sebep gösterilir. */
  lastErrorMessageKey?: string | null;
  lastErrorMeta?: Record<string, unknown> | null;
  /** Son gönderim denemesinin anı: zorla gönderimde bile art arda istek atılmasını engeller. */
  lastAttemptAt?: string | null;
  /** Ofise iletme (`/field/unprocessed`) son deneme anı (aynı amaçla). */
  reportAttemptAt?: string | null;
  /** Son deneme sunucuya ulaşmış olabilir mi (ağ kesildi/zaman aşımı/5xx)? Tekrarda "zaten yapıldı" yanıtı başarı sayılır. */
  ambiguous: boolean;
  /** İşlenemeyen kayıt ofise (`POST /field/unprocessed`) iletildi mi. */
  reported: boolean;
  /**
   * Ar-Ge tur 6 kalanları: kural reddi (form taşımayan işlem, bilinen kural kodu; `isRuleRejection`). Ofise iletilmez;
   * teknisyen ne yapacağını görür ve kaydı kaldırabilir.
   */
  ruleRejected?: boolean;
  /**
   * 24.12.2026 — veri taşıyan kayıt (ör. çekimsiz açılan arıza): kural reddi olsa bile ofise iletilir
   * (teknisyenin bildirdiği arıza sessizce telefonda kalmasın).
   */
  alwaysReport?: boolean;
  /**
   * 24.12.2026 denetim (mobil-03): art arda alınan sunucu hatası (5xx) sayısı ve ilkinin anı. Sınır aşılınca kayıt
   * "işlenemedi" olur (`stuck`), ofise iletilir ve sıra devam eder (`outboxStuck`, packages/shared).
   */
  serverErrors?: number;
  serverErrorSince?: string | null;
  stuck?: boolean;
  /**
   * 24.12.2026 denetim (mobil-10): ofise iletme kalıcı hata aldı (ör. kayıt çok büyük). Yeniden denenmez; teknisyen
   * içeriği görür ve onaylayarak listeden kaldırabilir.
   */
  reportFailed?: boolean;
  /** mobil-10: içerik iletilemedi ama ofise kısa (içeriksiz) uyarı düştü. */
  officeNotified?: boolean;
  /** Sunucunun başarı yanıtından saklanan kısa özet (ör. açılan arızanın kimliği ve numarası). */
  result?: OutboxResult | null;
  sentAt: string | null;
};

export type OutboxResult = { id?: string; number?: string; status?: string };

export type NewOutboxItem = Pick<OutboxItem, 'clientId' | 'action' | 'method' | 'path' | 'body' | 'multipart' | 'files' | 'label'> &
  Partial<Pick<OutboxItem, 'refType' | 'refId' | 'createdAt' | 'alwaysReport'>>;

/** Telefondaki yerel veritabanı (SQLite; web ön izlemesinde ve testte bellek). */
export interface LocalDb {
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string | null): Promise<void>;
  /** Anahtarı `prefix` ile başlayan kayıtlar (ör. `draft:` taslakları). */
  listMeta(prefix: string): Promise<{ key: string; value: string }[]>;
  outboxInsert(item: OutboxItem): Promise<void>;
  /** `seq` sırasıyla. */
  outboxList(statuses?: OutboxStatus[]): Promise<OutboxItem[]>;
  outboxGet(clientId: string): Promise<OutboxItem | null>;
  outboxUpdate(clientId: string, patch: Partial<OutboxItem>): Promise<void>;
  outboxDelete(clientId: string): Promise<void>;
  outboxNextSeq(): Promise<number>;
  /** Tüm iş verisini siler (paket, kuyruk, taslaklar). Kurulum kimliği ve dil tercihi ayrı depodadır. */
  wipe(): Promise<void>;
}

/** Kuyruk dosyaları (fotoğraf/imza). Kamera görüntüsü galeriye yazılmaz; yalnız uygulamanın kendi alanında durur. */
export interface FileStore {
  /** Kaynağı (kamera önbelleği) `outbox/<clientId>/<name>` altına taşır; yeni adresi döner. */
  keep(clientId: string, srcUri: string, name: string): Promise<string>;
  /** Bellekte üretilen dosyayı (imza PNG'si) `outbox/<clientId>/<name>` olarak yazar; adresini döner. */
  writeBytes(clientId: string, name: string, bytes: Uint8Array): Promise<string>;
  remove(clientId: string): Promise<void>;
  removeFile(uri: string): Promise<void>;
  wipeAll(): Promise<void>;
}
