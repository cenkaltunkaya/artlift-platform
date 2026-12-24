import {
  classifyOutboxResponse,
  isOutboxServerError,
  isRuleRejection,
  OUTBOX_HANDOVER_MIN_SERVER_ERRORS,
  outboxStuck,
  outboxReminderDue,
  outboxRetryDelayMs,
  type OutboxOutcome,
  type OutboxResponse,
} from '@artlift/shared';
import type { FileStore, LocalDb, NewOutboxItem, OutboxItem, OutboxResult } from './types';

/**
 * Gönderim kuyruğu (mimari M.3, M.4). Kurallar `packages/shared/src/outbox-rules.ts`'teki saf sınıflandırmadan gelir:
 * - 2xx → SENT (dosyalar silinir)
 * - ağ hatası / 408 / 429 / 5xx / 426 → kuyruk DURUR, artan aralıkla tekrar (30 sn → 15 dk)
 * - 401 → istemci token'ı yeniler; yine 401 ise beklenir (yeniden giriş), veri silinmez
 * - 401 SESSION_WIPE → yerel veri silinir
 * - 400/403/404/409/410/422 (ve diğer 4xx) → İŞLENEMEDİ: ham kayıt `POST /field/unprocessed`'e, kuyruk sıradakine geçer
 *   (Ar-Ge tur 6 kalanları: form taşımayan işlemin kural reddi ofise iletilmez; `ruleRejected`, teknisyen düzeltir)
 * - mobil-03 (24.12.2026): aynı kayıt art arda 10 kez 5xx alırsa ya da ilk 5xx'ten beri 2 saat geçtiyse "işlenemedi" olur,
 *   ofise iletilir ve sıra devam eder (tek kayıt arkasındakileri sonsuza kadar bekletmez)
 * Sıra korunur; paralel gönderim yok.
 */

/** Gönderim yanıtı: sınıflandırma için durum + kod; ekranda sebep göstermek için hata metni anahtarı ve parametreleri. */
export type TransportResponse = OutboxResponse & { messageKey?: string | null; meta?: Record<string, unknown> | null; data?: unknown };

/** Başarı yanıtından yalnız kimlik / numara / durum saklanır (ekranda "AR-… açıldı" demek ve çift satırı önlemek için). */
export function resultOf(data: unknown): OutboxResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const out: OutboxResult = {};
  for (const k of ['id', 'number', 'status'] as const) if (typeof d[k] === 'string') out[k] = d[k];
  return Object.keys(out).length ? out : null;
}

export interface OutboxTransport {
  /** Kaydı asıl ucuna gönderir. Ağ hatasında `status` boş döner (fırlatmaz). */
  send(item: OutboxItem): Promise<TransportResponse>;
  /**
   * İşlenemeyen kaydı ofise iletir (`POST /field/unprocessed`, dosyalarıyla).
   * OK: kaydedildi · OK_NO_FILES: dosyalar çok büyüktü, kayıt dosyasız iletildi (dosyalar telefonda kalır) ·
   * RETRY: çekim yok, sonra tekrar · GIVE_UP: kalıcı hata (telefonda kalır) ·
   * NOTIFIED (mobil-10): kayıt iletilemedi ama ofise içeriksiz kısa uyarı düştü (içerik telefonda kalır).
   */
  reportUnprocessed(item: OutboxItem): Promise<ReportOutcome>;
}

export type ReportOutcome = 'OK' | 'OK_NO_FILES' | 'RETRY' | 'GIVE_UP' | 'NOTIFIED';

export type FlushResult = { sent: number; unprocessed: number; stopped: OutboxOutcome | null; wiped: boolean };

/**
 * 24.12.2026 — "Bekleyen işlemler"de tek kaydı "Yeniden gönder" sonucu (docs/01 B.4):
 * - SENT: gitti · UNPROCESSED: sunucu (yine) kabul etmedi; sebep kayıtta
 * - WAITING: denendi ama sunucuya ulaşılamadı; kayıt sırada, kendiliğinden yeniden denenir
 * - BLOCKED: öndeki kayıt gidemediği için sıra buna gelmedi (`blockedBy`); sıra bozulmaz
 * - TOO_SOON: birkaç saniye önce denendi (art arda istek atılmaz)
 * - NOT_ALLOWED: kayıt yok, zaten gitmiş ya da ofise iletilmiş (ofis bağlayacak; çift kayıt olmasın)
 */
export type ResendKind = 'SENT' | 'UNPROCESSED' | 'WAITING' | 'BLOCKED' | 'TOO_SOON' | 'NOT_ALLOWED';
export type ResendResult = { kind: ResendKind; item: OutboxItem | null; blockedBy: OutboxItem | null; sent: number };

/**
 * Kayıt elle yeniden gönderilebilir mi: bekleyen kayıt her zaman; "işlenemedi" kaydı yalnız ofise İLETİLMEMİŞSE (kural
 * reddi ya da iletimi bekleyen). Ofise iletilen kaydın dosyaları telefondan silinmiştir ve ofis onu elle bağlar; telefon
 * da yeniden gönderirse aynı iş iki kez yazılabilir.
 */
export const canResend = (item: Pick<OutboxItem, 'status' | 'reported'>) =>
  item.status === 'PENDING' || (item.status === 'UNPROCESSED' && !item.reported);

/** Kayıt listeden kaldırılabilir mi: gönderilmiş; ofise iletilmiş; kural reddi; ya da ofise iletilemeyeceği kesinleşmiş (mobil-10). */
export const canDismiss = (item: Pick<OutboxItem, 'status' | 'reported' | 'ruleRejected' | 'reportFailed'>) =>
  item.status === 'SENT' || (item.status === 'UNPROCESSED' && (!!item.reported || !!item.ruleRejected || !!item.reportFailed));

/**
 * Sekmedeki kırmızı sayı: bekleyen + ofise iletilmeyi bekleyen kayıtlar. Ofise iletilemeyeceği kesinleşen kayıt (mobil-10)
 * sayılmaz: yapılacak bir gönderim kalmamıştır, kayıt listede "iletilemedi" olarak durur.
 */
export const countsAsWaiting = (item: Pick<OutboxItem, 'status' | 'reported' | 'ruleRejected' | 'reportFailed'>) =>
  item.status === 'PENDING' || item.status === 'SENDING' || (item.status === 'UNPROCESSED' && !item.reported && !item.reportFailed);

/**
 * mobil-03: bekleyen kayıt elle ofise devredilebilir mi ("Ofise ilet ve devam et"): sunucuya ulaşıp art arda en az 3 kez
 * sunucu hatası almış olmalı. Çekimsizlik / oturum beklemesinde devredilmez (ofise de ulaşılamaz; kayıt zaten gidecek).
 */
export const canHandOver = (item: Pick<OutboxItem, 'status' | 'serverErrors'>) =>
  item.status === 'PENDING' && (item.serverErrors ?? 0) >= OUTBOX_HANDOVER_MIN_SERVER_ERRORS;

/**
 * İlk deneme sunucuya ulaşmış ama yanıt kaybolmuşsa, tekrar gönderimde gelen bu kodlar "zaten yapıldı" demektir:
 * kayıt gönderilmiş sayılır (ofise boşuna "işlenemedi" düşmesin). Yalnız `ambiguous` kayıtta uygulanır.
 */
export const ALREADY_APPLIED_CODES = new Set(['MAINTENANCE_ALREADY_DONE', 'FAULT_CLOSED']);
/**
 * mobil-26 (2): "Sonra döneceğim" (leave-site) ilk denemede sunucuya ulaşıp yanıtı kaybolduysa arıza artık "sürüyor"
 * değildir; tekrar gönderimde gelen FAULT_NOT_IN_PROGRESS "zaten ayrıldınız" demektir. Yalnız bu uç için geçerlidir
 * (başka işlemde aynı kod gerçek bir reddir).
 */
export function alreadyApplied(item: Pick<OutboxItem, 'ambiguous' | 'path'>, code: string | null | undefined): boolean {
  if (!item.ambiguous || !code) return false;
  if (ALREADY_APPLIED_CODES.has(code)) return true;
  return code === 'FAULT_NOT_IN_PROGRESS' && /^\/faults\/[^/]+\/leave-site$/.test(item.path);
}
/**
 * 19.12.2026: binanın konumu kuyruktaki kayıt gidene kadar başkası tarafından kaydedilmişse (409 LOCATION_ALREADY_SET)
 * amaç zaten gerçekleşmiştir: kayıt gönderilmiş sayılır (ofise "işlenemedi" düşmez), sıradaki başlatma normal sürer.
 */
export const SATISFIED_CODES = new Set(['LOCATION_ALREADY_SET']);

/**
 * Aynı kayıt için iki deneme arasındaki en kısa süre. "Şimdi gönder", ekran yenileme veya bir döngü kuyruğu üst üste
 * tetiklese bile (zorla gönderim dahil) aynı kayıt bu süre dolmadan yeniden gönderilmez; sunucuya art arda istek gitmez.
 */
export const MIN_ATTEMPT_GAP_MS = 10_000;

/** Gönderilmiş kayıtlar ekranda bu kadar süre "gönderildi" olarak görünür, sonra silinir. */
export const SENT_RETENTION_MS = 24 * 3_600_000;

export interface OutboxDeps {
  db: LocalDb;
  files: FileStore;
  transport: OutboxTransport;
  now?: () => Date;
  /** 401 SESSION_WIPE: telefondaki iş verisi silinir (oturum yöneticisi yapar). */
  onWipe?: () => Promise<void>;
  /** Kuyruk değişti (ekranlar ve cihaz nabzı için). */
  onChange?: () => void;
}

export class Outbox {
  private flushing: Promise<FlushResult> | null = null;
  private readonly now: () => Date;

  constructor(private readonly d: OutboxDeps) {
    this.now = d.now ?? (() => new Date());
  }

  async enqueue(input: NewOutboxItem): Promise<OutboxItem> {
    const item: OutboxItem = {
      refType: null,
      refId: null,
      ...input,
      createdAt: input.createdAt ?? this.now().toISOString(),
      seq: await this.d.db.outboxNextSeq(),
      attempts: 0,
      status: 'PENDING',
      nextAttemptAt: null,
      lastErrorStatus: null,
      lastErrorCode: null,
      ambiguous: false,
      reported: false,
      sentAt: null,
    };
    await this.d.db.outboxInsert(item);
    this.d.onChange?.();
    return item;
  }

  list() {
    return this.d.db.outboxList();
  }

  get(clientId: string) {
    return this.d.db.outboxGet(clientId);
  }

  /** Bekleyen (gönderilmemiş) kayıt sayısı ve en eskisi: cihaz nabzı ve 12 saat hatırlatması için. */
  async pendingSummary(): Promise<{ count: number; oldestAt: string | null }> {
    const rows = await this.d.db.outboxList(['PENDING', 'SENDING']);
    return { count: rows.length, oldestAt: rows[0]?.createdAt ?? null };
  }

  async reminderDue(): Promise<boolean> {
    const s = await this.pendingSummary();
    return outboxReminderDue(s.oldestAt ? new Date(s.oldestAt) : null, this.now());
  }

  /**
   * Sıradaki otomatik denemeye kalan süre (ms); bekleyen kayıt yoksa `null`. Uygulama bu süre dolunca kuyruğu yeniden
   * dener (15 dakikalık genel yenilemeyi beklemeden: 30 sn → 15 dk artan aralık gerçekten uygulanır).
   */
  async nextAttemptInMs(): Promise<number | null> {
    const [first] = await this.d.db.outboxList(['PENDING']);
    if (!first) return null;
    const due = Math.max(
      first.nextAttemptAt ? new Date(first.nextAttemptAt).getTime() : 0,
      first.lastAttemptAt ? new Date(first.lastAttemptAt).getTime() + MIN_ATTEMPT_GAP_MS : 0,
    );
    return Math.max(0, due - this.now().getTime());
  }

  /**
   * 24.12.2026 — tek kaydı "Yeniden gönder" (docs/01 B.4). Bekleme süresi yok sayılır; kuyruk yine `seq` sırasıyla gider
   * (başlatma, tamamlamadan önce gitmelidir): öndeki bekleyen kayıtlar da birlikte denenir, öndeki gidemezse bu kayıt da
   * bekler. "İşlenemedi" kaydı (ofise iletilmemişse) aynı tekil kimlik ve aynı sırayla yeniden beklemeye alınıp denenir;
   * yeni kayıt açılmaz, sunucu aynı `clientId`'yi ikinci kez yazmaz.
   */
  async resend(clientId: string): Promise<ResendResult> {
    const idle = async () => {
      while (this.flushing) await this.flushing.catch(() => undefined);
    };
    await idle();
    const item = await this.d.db.outboxGet(clientId);
    if (!item || !canResend(item)) return { kind: 'NOT_ALLOWED', item, blockedBy: null, sent: 0 };
    if (item.status === 'UNPROCESSED') {
      await this.d.db.outboxUpdate(clientId, { status: 'PENDING', nextAttemptAt: null, ruleRejected: false, stuck: false, serverErrors: 0, serverErrorSince: null, reportFailed: false });
      this.d.onChange?.();
      await idle();
    }
    const r = await this.flush({ force: true });
    const after = await this.d.db.outboxGet(clientId);
    const done = (kind: ResendKind, blockedBy: OutboxItem | null = null): ResendResult => ({ kind, item: after, blockedBy, sent: r.sent });
    if (!after) return done('NOT_ALLOWED');
    if (after.status === 'SENT') return done('SENT');
    if (after.status === 'UNPROCESSED') return done('UNPROCESSED');
    if (after.attempts > item.attempts) return done('WAITING');
    const ahead = (await this.d.db.outboxList(['PENDING'])).find((o) => o.seq < after.seq) ?? null;
    return ahead ? done('BLOCKED', ahead) : done('TOO_SOON');
  }

  /** Aynı anda tek gönderim turu (çağıranlar aynı sonucu bekler). */
  flush(opts: { force?: boolean } = {}): Promise<FlushResult> {
    this.flushing ??= this.run(!!opts.force).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async run(force: boolean): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, unprocessed: 0, stopped: null, wiped: false };
    const now = this.now();
    const triedReport = new Set<string>();
    // Uygulama gönderim sırasında kapandıysa "gönderiliyor"da kalan kayıt yeniden beklemeye alınır (belirsiz).
    for (const s of await this.d.db.outboxList(['SENDING']))
      await this.d.db.outboxUpdate(s.clientId, { status: 'PENDING', ambiguous: true });

    for (const item of await this.d.db.outboxList(['PENDING'])) {
      if (!force && item.nextAttemptAt && new Date(item.nextAttemptAt).getTime() > now.getTime()) {
        result.stopped = 'RETRY';
        break; // sıra korunur: öndeki kayıt beklerken arkadakiler gönderilmez
      }
      // Zorla gönderimde de kesin alt sınır: aynı kayıt birkaç saniye içinde ikinci kez gönderilmez (döngü koruması).
      if (item.lastAttemptAt && now.getTime() - new Date(item.lastAttemptAt).getTime() < MIN_ATTEMPT_GAP_MS) {
        result.stopped = 'RETRY';
        break;
      }
      await this.d.db.outboxUpdate(item.clientId, { status: 'SENDING', lastAttemptAt: this.now().toISOString() });
      const res = await this.d.transport.send(item);
      let outcome = classifyOutboxResponse(res);
      if (outcome === 'UNPROCESSED' && alreadyApplied(item, res.code)) outcome = 'SENT';
      if (outcome === 'UNPROCESSED' && res.code && SATISFIED_CODES.has(res.code)) outcome = 'SENT';
      const attempts = item.attempts + 1;

      if (outcome === 'SENT') {
        await this.d.db.outboxUpdate(item.clientId, {
          status: 'SENT',
          attempts,
          sentAt: this.now().toISOString(),
          lastErrorStatus: null,
          lastErrorCode: null,
          lastErrorMessageKey: null,
          lastErrorMeta: null,
          files: [],
          result: resultOf(res.data),
        });
        await this.d.files.remove(item.clientId);
        result.sent++;
        this.d.onChange?.();
        continue;
      }
      if (outcome === 'WIPE') {
        result.wiped = true;
        result.stopped = 'WIPE';
        await this.d.onWipe?.();
        return result;
      }
      if (outcome === 'UNPROCESSED') {
        const ruleRejected = !item.alwaysReport && isRuleRejection(item.action, res.code);
        await this.d.db.outboxUpdate(item.clientId, {
          status: 'UNPROCESSED',
          attempts,
          lastErrorStatus: res.status ?? null,
          lastErrorCode: res.code ?? null,
          lastErrorMessageKey: res.messageKey ?? null,
          lastErrorMeta: res.meta ?? null,
          ruleRejected,
        });
        result.unprocessed++;
        triedReport.add(item.clientId);
        // Kural reddinde ofisin yapacağı bir şey yok: kayıt ofise iletilmez (dosya da taşımaz).
        if (!ruleRejected) await this.report(item.clientId);
        this.d.onChange?.();
        continue;
      }
      // RETRY veya REFRESH (istemci yenilemeyi denedi, olmadı): kuyruk durur, artan aralıkla tekrar.
      const ambiguous = !res.status || res.status >= 500 || res.status === 408;
      // mobil-03: kayda özel sunucu hatası sayılır; sınır aşılınca kayıt ofise devredilir ve sıra devam eder.
      const serverError = isOutboxServerError(res);
      const serverErrors = serverError ? (item.serverErrors ?? 0) + 1 : (item.serverErrors ?? 0);
      const serverErrorSince = serverError ? (item.serverErrorSince ?? this.now().toISOString()) : (item.serverErrorSince ?? null);
      if (serverError && outboxStuck({ serverErrors, since: serverErrorSince ? new Date(serverErrorSince) : null }, this.now())) {
        await this.d.db.outboxUpdate(item.clientId, {
          status: 'UNPROCESSED',
          attempts,
          ambiguous: true,
          serverErrors,
          serverErrorSince,
          stuck: true,
          ruleRejected: false,
          lastErrorStatus: res.status ?? null,
          lastErrorCode: res.code ?? null,
          lastErrorMessageKey: res.messageKey ?? null,
          lastErrorMeta: res.meta ?? null,
        });
        result.unprocessed++;
        triedReport.add(item.clientId);
        await this.report(item.clientId);
        this.d.onChange?.();
        continue;
      }
      await this.d.db.outboxUpdate(item.clientId, {
        status: 'PENDING',
        attempts,
        ambiguous: item.ambiguous || ambiguous,
        lastErrorStatus: res.status ?? null,
        lastErrorCode: res.code ?? null,
        serverErrors,
        serverErrorSince,
        nextAttemptAt: new Date(this.now().getTime() + outboxRetryDelayMs(attempts)).toISOString(),
      });
      result.stopped = outcome;
      this.d.onChange?.();
      break;
    }

    // Ofise iletilemeyen işlenemedi kayıtları (çekim yoktu) tekrar denenir; eski "gönderildi" satırları temizlenir.
    if (result.stopped !== 'RETRY') {
      for (const u of await this.d.db.outboxList(['UNPROCESSED'])) if (!u.reported && !u.ruleRejected && !triedReport.has(u.clientId)) await this.report(u.clientId);
    }
    for (const s of await this.d.db.outboxList(['SENT']))
      if (s.sentAt && now.getTime() - new Date(s.sentAt).getTime() > SENT_RETENTION_MS) await this.d.db.outboxDelete(s.clientId);
    return result;
  }

  private async report(clientId: string) {
    const item = await this.d.db.outboxGet(clientId);
    if (!item || item.status !== 'UNPROCESSED' || item.reported || item.ruleRejected || item.reportFailed) return;
    const at = this.now();
    if (item.reportAttemptAt && at.getTime() - new Date(item.reportAttemptAt).getTime() < MIN_ATTEMPT_GAP_MS) return;
    await this.d.db.outboxUpdate(clientId, { reportAttemptAt: at.toISOString() });
    const r = await this.d.transport.reportUnprocessed(item);
    if (r === 'OK') {
      // Dosyalar artık sunucuda: telefondan silinir, kayıt "işlenemedi" olarak listede kalır.
      await this.d.db.outboxUpdate(clientId, { reported: true, files: [] });
      await this.d.files.remove(clientId);
    } else if (r === 'OK_NO_FILES') {
      await this.d.db.outboxUpdate(clientId, { reported: true });
    } else if (r === 'GIVE_UP' || r === 'NOTIFIED') {
      // mobil-10: ofise iletme kalıcı hata aldı (ör. kayıt çok büyük): her turda yeniden denenmez. Kayıt ve dosyaları
      // telefonda kalır; teknisyen içeriğini görür ve onaylayarak kaldırabilir (ya da "Yeniden gönder" dener).
      await this.d.db.outboxUpdate(clientId, { reportFailed: true, officeNotified: r === 'NOTIFIED' });
    }
  }

  /**
   * mobil-03 — "Ofise ilet ve devam et": art arda sunucu hatası alan bekleyen kayıt, otomatik sınırı (10 deneme / 2 saat)
   * beklemeden "işlenemedi" yapılıp ofise iletilir; sıra arkadaki kayıtlarla devam eder. Kayıt silinmez.
   */
  async handOver(clientId: string): Promise<boolean> {
    while (this.flushing) await this.flushing.catch(() => undefined);
    const item = await this.d.db.outboxGet(clientId);
    if (!item || !canHandOver(item)) return false;
    await this.d.db.outboxUpdate(clientId, { status: 'UNPROCESSED', stuck: true, ruleRejected: false, lastErrorStatus: item.lastErrorStatus ?? 500 });
    await this.report(clientId);
    this.d.onChange?.();
    return true;
  }

  /**
   * Kullanıcı "işlenemedi" kaydını listeden kaldırır (ofise iletilmişse, kural reddiyse ya da — mobil-10 — ofise
   * iletilemeyeceği kesinleşmişse; ekran bu son durumda içeriği gösterip onay ister).
   */
  async dismiss(clientId: string): Promise<boolean> {
    const item = await this.d.db.outboxGet(clientId);
    if (!item || !canDismiss(item)) return false;
    await this.d.db.outboxDelete(clientId);
    await this.d.files.remove(clientId);
    this.d.onChange?.();
    return true;
  }
}
