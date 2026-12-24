import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  BACKUP_KINDS,
  BACKUP_NAME_RE,
  BACKUP_OFFSITE_STALE_HOURS,
  BACKUP_STALE_HOURS,
  backupRestoreSchema,
  type BackupItem,
  type BackupOffsite,
  type BackupKind,
  type BackupOverview,
  type BackupRestoreTest,
  type BackupRestoreState,
} from '@artlift/shared';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../db/prisma.service.js';
import { AppError, Errors } from '../common/errors.js';
import { FieldCipher } from '../common/crypto.js';
import type { AuthContext } from '../common/request.js';
import { AuditService } from '../audit/audit.service.js';
import { verifyPassword } from '../auth/password.js';
import { verifyTotp } from '../auth/totp.js';

/** Onay belirtecinin ömrü (hazırla → onayla arası). */
const TOKEN_TTL_MS = 10 * 60_000;
/** İsteğin sunucudaki görev tarafından alınması gereken süre (sonra geçersiz). */
const REQUEST_TTL_MS = 15 * 60_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_STATE_FILE = 512 * 1024;

/** guvenlik-24: "şimdi yedek al" isteğinin adı (istek-isle.sh ile aynı) ve alınan yedeğin temizlik için geçerli olduğu süre. */
const NEW_BACKUP = 'yeni-yedek';
const PRE_BACKUP_TTL_MS = 30 * 60_000;
/** Sunucudan hiç yanıt gelmezse / yedek bu kadar sürede bitmezse "alınamadı" sayılır. */
const PRE_BACKUP_SILENT_MS = 3 * 60_000;
const PRE_BACKUP_MAX_MS = 60 * 60_000;

interface PreBackup {
  userId: string;
  tenantId: string;
  sessionId: string;
  startedAt: number;
}

interface PendingToken {
  userId: string;
  tenantId: string;
  sessionId: string;
  backupId: string;
  expires: number;
}

/** Sunucudaki betiklerin yazdığı dosyaların (deploy/yedek/) biçimi; alan adları betikle aynı (Türkçe). */
interface StateList {
  guncelleme?: string;
  disk?: { yuzde?: number };
  yedekler?: { ad?: string; tur?: string; olusturma?: string; boyut?: number; dogrulandi?: boolean }[];
}
interface StateLast {
  sonDeneme?: string;
  sonDenemeBasarili?: boolean;
  sonBasari?: string | null;
  sonHata?: string | null;
  disk?: number;
}
interface StateRestore {
  id?: string;
  ad?: string;
  durum?: string;
  adim?: string;
  yuzde?: number;
  baslangic?: string;
  guncelleme?: string;
  bitis?: string;
  hata?: string;
}

/** İmzalanan alanlar ve sıra sunucudaki istek-isle.sh ile birebir aynıdır. */
export function signRequest(secret: string, r: { id: string; backup: string; tenant: string; userId: string; createdAt: string; expiresAt: string }) {
  return createHmac('sha256', secret).update(`v1|${r.id}|${r.backup}|${r.tenant}|${r.userId}|${r.createdAt}|${r.expiresAt}`).digest('hex');
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/**
 * Aşama 15 (mimari 15.3): yedek listesi ve tek tuşla geri dönüş. API arşivlere ve Docker'a erişmez: yalnız sunucunun
 * yazdığı durum dosyalarını okur ve geri dönüş isteğini imzalı bir dosya olarak bırakır; işi sunucudaki ayrı görev yapar.
 */
@Injectable()
export class BackupService {
  private readonly cipher: FieldCipher;
  private readonly tokens = new Map<string, PendingToken>();
  private readonly preBackups = new Map<string, PreBackup>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.cipher = new FieldCipher(env.ENCRYPTION_KEY);
  }

  get tenantSlug() {
    return this.env.BACKUP_TENANT_SLUG ?? this.env.DEFAULT_TENANT_SLUG;
  }

  private readJson<T>(path: string): T | null {
    try {
      if (statSync(path).size > MAX_STATE_FILE) return null;
      return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  get stateDir() {
    return this.env.BACKUP_STATE_DIR;
  }

  private statePath(name: string) {
    return join(this.env.BACKUP_STATE_DIR, name);
  }

  /** Sunucuda yedek sistemi kurulu mu (betikler en az bir kez durum yazdı mı). */
  installed() {
    return existsSync(this.statePath('yedekler.json')) || existsSync(this.statePath('son-yedek.json'));
  }

  list(): BackupItem[] {
    const raw = this.readJson<StateList>(this.statePath('yedekler.json'));
    const out: BackupItem[] = [];
    for (const y of raw?.yedekler ?? []) {
      if (typeof y.ad !== 'string' || !BACKUP_NAME_RE.test(y.ad)) continue;
      const kind = (BACKUP_KINDS as readonly string[]).includes(String(y.tur)) ? (y.tur as BackupKind) : (y.ad.split('-').pop() as BackupKind);
      const created = typeof y.olusturma === 'string' && !Number.isNaN(Date.parse(y.olusturma)) ? new Date(y.olusturma).toISOString() : null;
      if (!created) continue;
      out.push({ id: y.ad, kind, createdAt: created, size: Number(y.boyut) || 0, verified: y.dogrulandi === true });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  diskPercent(): number | null {
    const raw = this.readJson<StateList>(this.statePath('yedekler.json'));
    const d = raw?.disk?.yuzde;
    return typeof d === 'number' && Number.isFinite(d) ? d : null;
  }

  /** Sunucudaki görevin henüz almadığı istekler (süresi geçmiş istek bekliyor sayılmaz; görev onu zaten reddeder). */
  private pendingRequestIds(now = Date.now()): string[] {
    try {
      const dir = this.env.BACKUP_REQUEST_DIR;
      return readdirSync(dir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.') && UUID_RE.test(f.slice(0, -5)))
        .filter((f) => now - statSync(join(dir, f)).mtimeMs < REQUEST_TTL_MS + 60_000)
        .map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }

  restoreState(now = new Date()): BackupRestoreState | null {
    const pending = this.pendingRequestIds(now.getTime());
    if (pending.length)
      return { id: pending[0]!, status: 'BEKLIYOR', step: 'BEKLIYOR', percent: 0, backupId: null, startedAt: null, finishedAt: null, error: null };
    const r = this.readJson<StateRestore>(this.statePath('geri-yukleme.json'));
    if (!r?.id || !r.durum) return null;
    let status: BackupRestoreState['status'] | null = r.durum === 'CALISIYOR' || r.durum === 'BASARILI' || r.durum === 'BASARISIZ' ? r.durum : null;
    if (!status) return null;
    // Görev yarıda kesildiyse (sunucu kapandı vb.) 3 saat sonra "sürüyor" sayılmaz; yeni dönüşü engellemez.
    let error = typeof r.hata === 'string' ? r.hata.slice(0, 60) : null;
    if (status === 'CALISIYOR' && now.getTime() - Date.parse(r.guncelleme ?? r.baslangic ?? '') > 3 * 3600_000) {
      status = 'BASARISIZ';
      error = 'ZAMAN_ASIMI';
    }
    // Biten dönüş 24 saat ekranda kalır.
    if (status !== 'CALISIYOR' && r.bitis && now.getTime() - Date.parse(r.bitis) > 24 * 3600_000) return null;
    return {
      id: r.id,
      status,
      step: String(r.adim ?? ''),
      percent: Math.max(0, Math.min(100, Number(r.yuzde) || 0)),
      backupId: typeof r.ad === 'string' && BACKUP_NAME_RE.test(r.ad) ? r.ad : null,
      startedAt: r.baslangic ?? null,
      finishedAt: r.bitis ?? null,
      error,
    };
  }

  lastStatus() {
    const s = this.readJson<StateLast>(this.statePath('son-yedek.json'));
    return {
      lastSuccessAt: typeof s?.sonBasari === 'string' ? s.sonBasari : null,
      lastAttemptAt: typeof s?.sonDeneme === 'string' ? s.sonDeneme : null,
      lastAttemptOk: typeof s?.sonDenemeBasarili === 'boolean' ? s.sonDenemeBasarili : null,
      lastError: typeof s?.sonHata === 'string' ? s.sonHata : null,
    };
  }

  /** guvenlik-11: aylık geri yükleme denemesinin sunucudaki betiğin yazdığı son sonucu. */
  restoreTest(): BackupRestoreTest | null {
    const r = this.readJson<{ zaman?: unknown; basarili?: unknown; ad?: unknown; dosyaOrnek?: unknown }>(this.statePath('son-deneme.json'));
    if (!r || typeof r.zaman !== 'string' || Number.isNaN(Date.parse(r.zaman)) || typeof r.basarili !== 'boolean') return null;
    return {
      at: new Date(r.zaman).toISOString(),
      ok: r.basarili,
      backupId: typeof r.ad === 'string' && BACKUP_NAME_RE.test(r.ad) ? r.ad : null,
      files: Number.isFinite(Number(r.dosyaOrnek)) ? Number(r.dosyaOrnek) : 0,
    };
  }

  /**
   * mimari-01: yedeğin sunucu dışındaki kopyası. Betik `dis-kopya.json` yazar; hedef tanımlı değilse `configured: false`.
   * Hedef tanımlıyken ilk kopya henüz denenmediyse (yeni açıldı) uyarı sayılmaz.
   */
  offsite(now = new Date()): BackupOffsite | null {
    const r = this.readJson<{ tanimli?: unknown; sonBasari?: unknown; sonDeneme?: unknown; sonDenemeBasarili?: unknown }>(this.statePath('dis-kopya.json'));
    if (!r || typeof r.tanimli !== 'boolean') return null;
    if (!r.tanimli) return { configured: false, lastCopyAt: null, lastAttemptOk: null, stale: false };
    const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
    const lastCopyAt = iso(r.sonBasari);
    const lastAttemptOk = typeof r.sonDenemeBasarili === 'boolean' ? r.sonDenemeBasarili : null;
    const attempted = iso(r.sonDeneme) !== null;
    const stale = lastAttemptOk === false || (attempted && (!lastCopyAt || now.getTime() - Date.parse(lastCopyAt) > BACKUP_OFFSITE_STALE_HOURS * 3600_000));
    return { configured: true, lastCopyAt, lastAttemptOk, stale };
  }

  /** Son başarılı gece yedeği 26 saatten eski veya son deneme başarısız (yedek sistemi kurulu değilse false). */
  isStale(now = new Date()) {
    if (!this.installed()) return false;
    const s = this.lastStatus();
    if (s.lastAttemptOk === false) return true;
    const last = s.lastSuccessAt ?? this.list().find((b) => b.kind === 'gece' && b.verified)?.createdAt ?? null;
    if (!last) return existsSync(this.statePath('son-yedek.json'));
    return now.getTime() - Date.parse(last) > BACKUP_STALE_HOURS * 3600_000;
  }

  overview(now = new Date()): BackupOverview {
    const backups = this.list();
    const last = this.lastStatus();
    return {
      installed: this.installed(),
      restoreEnabled: this.installed() && !!this.env.BACKUP_REQUEST_SECRET,
      lastSuccessAt: last.lastSuccessAt,
      lastAttemptAt: last.lastAttemptAt,
      lastAttemptOk: last.lastAttemptOk,
      stale: this.isStale(now),
      diskPercent: this.diskPercent(),
      backups,
      latestNightlyId: backups.find((b) => b.kind === 'gece' && b.verified)?.id ?? null,
      restore: this.restoreState(now),
      restoreTest: this.restoreTest(),
      offsite: this.offsite(now),
    };
  }

  private assertRestorable(backupId: string) {
    if (!this.installed() || !this.env.BACKUP_REQUEST_SECRET) throw Errors.conflict('BACKUP_NOT_CONFIGURED');
    const b = this.list().find((x) => x.id === backupId);
    if (!b) throw new AppError(HttpStatus.NOT_FOUND, 'BACKUP_NOT_FOUND');
    if (!b.verified) throw Errors.conflict('BACKUP_NOT_VERIFIED');
    const r = this.restoreState();
    if (r && (r.status === 'BEKLIYOR' || r.status === 'CALISIYOR')) throw Errors.conflict('RESTORE_IN_PROGRESS');
    return b;
  }

  /**
   * Geri alınması zor işlemlerden önce kimlik doğrulama: şifre + (açıksa) iki adımlı kod. Açık kalmış bir oturumda
   * tek tıkla büyük hasar verilmesin (yedekten dönüşteki denetimin aynısı; guvenlik-24'te toplu temizlik de kullanır).
   */
  async assertReauth(auth: AuthContext, password: string, totp?: string, opts: { totpDone?: boolean } = {}) {
    const user = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { passwordHash: true, totpEnabled: true, totpSecretEnc: true } }),
    );
    if (!(await verifyPassword(user.passwordHash, password)))
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { password: 'errors.wrong_password' } });
    if (user.totpEnabled && !opts.totpDone) {
      if (!totp) throw new AppError(HttpStatus.UNAUTHORIZED, 'TOTP_REQUIRED');
      if (!user.totpSecretEnc || !verifyTotp(this.cipher.decrypt(user.totpSecretEnc), totp))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { totp: 'errors.invalid_code' } });
    }
  }

  /** Program sunucudan yedek isteyebiliyor mu (yedek sistemi kurulu + istek anahtarı var). */
  canRequestBackup() {
    return this.installed() && !!this.env.BACKUP_REQUEST_SECRET;
  }

  /**
   * guvenlik-24: toplu temizlikten hemen önce sunucudan yeni yedek ister (şifre + iki adımlı kod burada doğrulanır).
   * Sunucudaki görev imzalı isteği alıp `yedek-al.sh`'yi çalıştırır; sonuç `on-yedek/<id>.json`. Yedek alınırken program
   * çalışmaya devam eder. Yedek sistemi yoksa (yerel kurulum) `requestId` boş döner.
   */
  async requestPreBackup(auth: AuthContext, tenantSlug: string, input: { password: string; totp?: string }, ip: string, now = new Date()): Promise<{ requestId: string | null }> {
    await this.assertReauth(auth, input.password, input.totp);
    if (!this.canRequestBackup()) return { requestId: null };
    const r = this.restoreState();
    if (r && (r.status === 'BEKLIYOR' || r.status === 'CALISIYOR')) throw Errors.conflict('RESTORE_IN_PROGRESS');
    for (const [k, p] of this.preBackups) if (now.getTime() - p.startedAt > PRE_BACKUP_MAX_MS + PRE_BACKUP_TTL_MS) this.preBackups.delete(k);
    const req = {
      v: 1,
      id: randomUUID(),
      backup: NEW_BACKUP,
      tenant: tenantSlug,
      userId: auth.userId,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + REQUEST_TTL_MS).toISOString(),
    };
    // Dosya adı "yedek-" ile başlar: bekleyen GERİ DÖNÜŞ sayılmaz (pendingRequestIds yalnız kimlik adlı dosyaya bakar).
    this.writeRequest(`yedek-${req.id}`, JSON.stringify({ ...req, sig: signRequest(this.env.BACKUP_REQUEST_SECRET!, req) }));
    this.preBackups.set(req.id, { userId: auth.userId, tenantId: auth.tenantId, sessionId: auth.sessionId, startedAt: now.getTime() });
    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, { tenantId: auth.tenantId, userId: auth.userId, action: 'system.backup_requested', entityType: 'backup', entityId: req.id, after: { reason: 'data_cleanup' }, ip }),
    );
    return { requestId: req.id };
  }

  /** İstenen yedeğin durumu; yalnız isteyen kişinin aynı oturumu görür (başkasına 404). */
  preBackupState(auth: AuthContext, id: string, now = Date.now()): { status: 'PENDING' | 'READY' | 'FAILED'; backupId: string | null } {
    const p = this.preBackups.get(id);
    if (!p || p.userId !== auth.userId || p.tenantId !== auth.tenantId || p.sessionId !== auth.sessionId) throw Errors.notFound();
    const r = this.readJson<{ id?: unknown; durum?: unknown; ad?: unknown; zaman?: unknown }>(join(this.statePath('on-yedek'), `${id}.json`));
    const failed = { status: 'FAILED' as const, backupId: null };
    const pending = { status: 'PENDING' as const, backupId: null };
    if (!r || r.id !== id) {
      // Görev bir geri dönüş/yayın kilidini beklemez, isteği hemen alır; dosya hâlâ duruyorsa sırada demektir.
      const waiting = existsSync(join(this.env.BACKUP_REQUEST_DIR, `yedek-${id}.json`)) && now - p.startedAt < REQUEST_TTL_MS;
      return waiting || now - p.startedAt < PRE_BACKUP_SILENT_MS ? pending : failed;
    }
    if (r.durum === 'CALISIYOR') return now - p.startedAt < PRE_BACKUP_MAX_MS ? pending : failed;
    if (r.durum !== 'BASARILI') return failed;
    // Başarılı denen yedek listede ve doğrulanmış olmalı; temizlik için yarım saat geçerlidir.
    const backup = this.list().find((b) => b.id === r.ad && b.verified);
    const at = Date.parse(String(r.zaman ?? ''));
    return backup && now - at <= PRE_BACKUP_TTL_MS ? { status: 'READY', backupId: backup.id } : failed;
  }

  /** Temizlik için hazır yedek (yoksa null). */
  readyPreBackup(auth: AuthContext, id: string | undefined): string | null {
    if (!id || !this.preBackups.has(id)) return null;
    return this.preBackupState(auth, id).backupId;
  }

  /** Temizlik yapıldı: aynı yedek ikinci temizlik için kullanılamaz. */
  consumePreBackup(id: string) {
    this.preBackups.delete(id);
  }

  /** 1. adım: seçilen yedek için tek kullanımlık onay belirteci (oturuma, kişiye ve yedeğe bağlı; 10 dk). */
  prepare(auth: AuthContext, backupId: string, now = Date.now()) {
    const backup = this.assertRestorable(backupId);
    for (const [k, t] of this.tokens) if (t.expires < now || t.userId === auth.userId) this.tokens.delete(k);
    const token = randomBytes(32).toString('base64url');
    this.tokens.set(sha(token).toString('hex'), { userId: auth.userId, tenantId: auth.tenantId, sessionId: auth.sessionId, backupId, expires: now + TOKEN_TTL_MS });
    return { token, expiresAt: new Date(now + TOKEN_TTL_MS).toISOString(), backup };
  }

  /**
   * 2. adım: şifre (+ iki adımlı kod) ile onay. Belirteç her denemede tüketilir (yanlış şifrede yeniden hazırlanır).
   * İstek sunucudaki görev için imzalı dosya olarak yazılır; yanıt 202 (iş arka planda, ilerleme listede görünür).
   */
  async restore(auth: AuthContext, tenantSlug: string, input: z.output<typeof backupRestoreSchema>, ip: string) {
    const key = sha(input.token).toString('hex');
    const t = this.tokens.get(key);
    this.tokens.delete(key);
    const bound =
      !!t &&
      t.expires >= Date.now() &&
      t.userId === auth.userId &&
      t.tenantId === auth.tenantId &&
      t.sessionId === auth.sessionId &&
      t.backupId === input.backupId;
    if (!bound) throw Errors.conflict('RESTORE_TOKEN_INVALID');

    const user = await this.prisma.tx(auth.tenantId, (tx) =>
      tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { passwordHash: true, totpEnabled: true, totpSecretEnc: true } }),
    );
    if (!(await verifyPassword(user.passwordHash, input.password)))
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { password: 'errors.wrong_password' } });
    if (user.totpEnabled) {
      if (!input.totp) throw new AppError(HttpStatus.UNAUTHORIZED, 'TOTP_REQUIRED');
      if (!user.totpSecretEnc || !verifyTotp(this.cipher.decrypt(user.totpSecretEnc), input.totp))
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION', { fields: { totp: 'errors.invalid_code' } });
    }
    const backup = this.assertRestorable(input.backupId);

    const now = new Date();
    const req = {
      v: 1,
      id: randomUUID(),
      backup: backup.id,
      tenant: tenantSlug,
      userId: auth.userId,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + REQUEST_TTL_MS).toISOString(),
    };
    const sig = signRequest(this.env.BACKUP_REQUEST_SECRET!, req);
    this.writeRequest(req.id, JSON.stringify({ ...req, sig }));

    await this.prisma.tx(auth.tenantId, (tx) =>
      this.audit.log(tx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        action: 'system.backup_restore_requested',
        entityType: 'backup_restore',
        entityId: req.id,
        after: { backupId: backup.id, backupCreatedAt: backup.createdAt },
        ip,
      }),
    );
    return { requestId: req.id, backupId: backup.id };
  }

  /** Önce gizli geçici ad, sonra yeniden adlandırma: sunucudaki görev yarım dosya görmez. */
  private writeRequest(id: string, body: string) {
    const dir = this.env.BACKUP_REQUEST_DIR;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `.${id}.tmp`);
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, body);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, join(dir, `${id}.json`));
  }
}
