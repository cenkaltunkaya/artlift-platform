import { ApiError, type ApiClient, type LoginInput } from '../api/client';
import type { FileStore, LocalDb } from '../offline/types';
import { META } from '../offline/sync';

/**
 * Oturum yöneticisi (mimari M.2).
 * - Açılışta güvenli depodaki yenileme token'ıyla oturum geri gelir; çekim yoksa son bilinen kişi bilgisiyle açılır
 *   (teknisyen makine dairesinde uygulamayı açabilsin).
 * - 401 SESSION_WIPE (yönetici oturumu kapattı, kişi pasife alındı, hesap silindi): telefondaki paket, kuyruk, taslak ve
 *   dosyalar SİLİNİR, giriş ekranına dönülür.
 * - Süre dolması / şifre değişikliği: yalnız yeniden giriş istenir; telefondaki veri SİLİNMEZ.
 * - Çıkış ve başka kişinin girişi: bekleyen kayıt varsa ikinci onay istenir, sonra yerel veri silinir.
 */

export type Side = 'field' | 'office' | 'portal';

export type Me = {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
    locale: string;
    totpEnabled: boolean;
    mustChangePassword: boolean;
    /** Profil fotoğrafının dosya kimliği (23.12.2026); eski sunucu göndermezse yok. */
    photoFileId?: string | null;
    /** Ayarlar > Hızlı menü düzeni (ham; `lib/quick-menu.ts` güvenle okur). */
    quickMenu?: unknown;
  };
  roles: { id: string; name: string; side: 'COMPANY' | 'CUSTOMER' }[];
  permissions: string[];
  isOwner: boolean;
  twoFactorSetupRequired: boolean;
  /**
   * `phone`: firma telefonu (Ayarlar; "Ofisi ara" düğmesi). `callPhone`: şu an aranacak numara (mesai dışında nöbet
   * hattı). Eski sunucu göndermezse yok.
   */
  tenant: { name: string; primaryColor: string | null; logoUrl: string | null; phone?: string | null; callPhone?: string | null };
};

export type SignedOutReason = 'wiped' | 'expired' | 'logout' | null;

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut'; reason: SignedOutReason }
  | { status: 'signedIn'; me: Me; side: Side | null; offline: boolean };

/** Saha ekranlarını açan izinler (saha paketi izinleriyle aynı; mimari M.9). */
export const FIELD_PERMISSIONS = ['maintenance.perform', 'fault.claim', 'workorder.perform', 'inspection.record'];
/** Ofis hızlı işlerini açan izinler (Karar 4). */
export const OFFICE_PERMISSIONS = ['fault.read', 'fault.assign', 'quote.create', 'maintenance.read', 'field.unprocessed'];

export function availableSides(me: Pick<Me, 'roles' | 'permissions'>): Side[] {
  const p = new Set(me.permissions);
  const sides: Side[] = [];
  if (FIELD_PERMISSIONS.some((x) => p.has(x))) sides.push('field');
  if (OFFICE_PERMISSIONS.some((x) => p.has(x))) sides.push('office');
  if (me.roles.some((r) => r.side === 'CUSTOMER') || [...p].some((x) => x.startsWith('portal.') && x !== 'portal.manage'))
    sides.push('portal');
  return sides;
}

export type LoginOutcome =
  | { ok: true; mustChangePassword: boolean }
  | { ok: false; reason: 'OTHER_USER_PENDING'; pending: number };

export interface SessionDeps {
  api: ApiClient;
  db: LocalDb;
  files: FileStore;
  /** Bekleyen (gönderilmemiş) kayıt sayısı. */
  pendingCount: () => Promise<number>;
  /** Silme sonrası ek temizlik (zamanlanmış hatırlatmalar, ekran önbelleği, konum belleği). */
  onWiped?: () => Promise<void> | void;
  /** Çıkışta cihazın bildirim kaydını kapat (çekim yoksa sessizce geçer). */
  unregisterDevice?: () => Promise<void>;
}

const ME_KEY = 'session.me';
/** Açılışta sunucu yanıtı bu kadar beklenir; gelmezse son bilinen kişiyle çevrimdışı açılır. */
export const RESTORE_OFFLINE_AFTER_MS = 8_000;
/** Sunucuya ulaşılamadı: ağ hatası / zaman aşımı ya da sunucu hatası (oturum hakkında bir şey söylemez). */
const isUnreachable = (e: unknown) => e instanceof ApiError && (e.isNetwork || e.status >= 500 || e.status === 408 || e.status === 429);
const SIDE_KEY = 'session.side';

export class SessionManager {
  private st: SessionState = { status: 'loading' };
  private listeners = new Set<(s: SessionState) => void>();
  private wiping: Promise<void> | null = null;

  constructor(private readonly d: SessionDeps) {}

  get state() {
    return this.st;
  }

  subscribe(fn: (s: SessionState) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(s: SessionState) {
    this.st = s;
    for (const l of this.listeners) l(s);
  }

  private async savedSide(me: Me): Promise<Side | null> {
    const sides = availableSides(me);
    const saved = (await this.d.db.getMeta(SIDE_KEY)) as Side | null;
    if (saved && sides.includes(saved)) return saved;
    return sides.length === 1 ? sides[0]! : null;
  }

  /** Son bilinen kişi bilgisiyle çevrimdışı açılış; telefonda kayıt yoksa `false`. */
  private async openOffline(skip?: () => boolean): Promise<boolean> {
    const cached = await this.d.db.getMeta(ME_KEY);
    if (!cached) return false;
    let me: Me;
    try {
      me = JSON.parse(cached) as Me;
    } catch {
      return false;
    }
    const side = await this.savedSide(me);
    // Bu arada sunucu yanıt verdiyse (oturum açıldı ya da kapandı) eski bilgiyle üstüne yazılmaz.
    if (skip?.()) return true;
    this.set({ status: 'signedIn', me, side, offline: true });
    return true;
  }

  private async applyMe(me: Me) {
    await this.d.db.setMeta(ME_KEY, JSON.stringify(me));
    await this.d.db.setMeta(META.owner, me.user.id);
    this.set({ status: 'signedIn', me, side: await this.savedSide(me), offline: false });
  }

  /**
   * Açılış: token varsa kişi bilgisi alınır; sunucuya ulaşılamıyorsa son bilinen bilgiyle açılır.
   * 24.12.2026 (çekimsiz kullanım): "ulaşılamıyor" yalnız ağ hatası değildir; sunucu hatası (5xx/408/429) da kişiyi
   * giriş ekranına ATMAZ. Çekim "var ama gitmiyor" ise (kuyu dibi, zayıf sinyal) yanıt `offlineAfterMs` içinde gelmezse
   * beklemeden çevrimdışı açılır; yanıt sonradan gelirse oturum kendiliğinden çevrimiçi olur. Oturumu yalnız sunucunun
   * açık "geçersiz" yanıtı (401) kapatır; o durumda da telefondaki veri silinmez (SESSION_WIPE hariç).
   */
  async restore(opts: { offlineAfterMs?: number } = {}): Promise<SessionState> {
    let late = false;
    let settled = false;
    const attempt = (async () => {
      try {
        const me = await this.d.api.get<Me>('/me');
        // Geç gelen yanıt: bu arada oturum kapandıysa (silme / süre dolması) dokunulmaz.
        if (late && this.st.status !== 'signedIn') return;
        await this.applyMe(me);
      } catch (e) {
        if (late) {
          // Çevrimdışı açıldıktan sonra gelen açık ret: istemci kancaları (süre doldu / sil) çoğunu zaten işledi.
          if (e instanceof ApiError && e.status === 401 && this.st.status === 'signedIn') this.set({ status: 'signedOut', reason: 'expired' });
          return;
        }
        if (isUnreachable(e) && (await this.openOffline())) return;
        if (this.st.status !== 'signedOut')
          this.set({ status: 'signedOut', reason: e instanceof ApiError && e.code === 'SESSION_WIPE' ? 'wiped' : null });
      } finally {
        settled = true;
      }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), opts.offlineAfterMs ?? RESTORE_OFFLINE_AFTER_MS);
    });
    const first = await Promise.race([attempt.then(() => 'done' as const), timeout]);
    if (timer) clearTimeout(timer);
    if (first === 'timeout' && !settled) {
      const cached = await this.d.db.getMeta(ME_KEY);
      if (cached && !settled) {
        late = true;
        if (!(await this.openOffline(() => settled && this.st.status !== 'loading'))) {
          late = false;
          await attempt;
        }
      } else await attempt;
    }
    return this.st;
  }

  /**
   * Çevrimdışı açılmış oturumu çekim gelince tazeler (izin / dil / firma telefonu). Ulaşılamıyorsa aynen kalır;
   * sunucu oturumu geçersiz sayarsa istemci kancaları (yeniden giriş / silme) devreye girer.
   */
  async revalidate(): Promise<void> {
    if (this.st.status !== 'signedIn' || !this.st.offline) return;
    try {
      const me = await this.d.api.get<Me>('/me');
      if (this.st.status === 'signedIn') await this.applyMe(me);
    } catch {
      /* çekim yok ya da oturum kancalarla kapandı */
    }
  }

  /**
   * Giriş. Aynı telefonda başka kişi giriş yaparsa önceki kişinin yerel verisi silinir; önceki kişinin bekleyen kaydı
   * varsa önce `OTHER_USER_PENDING` döner (ekran uyarır, `discardOthers: true` ile tekrar çağrılır).
   */
  async login(input: LoginInput, opts: { discardOthers?: boolean } = {}): Promise<LoginOutcome> {
    const r = await this.d.api.login(input);
    const me = await this.d.api.get<Me>('/me');
    const owner = await this.d.db.getMeta(META.owner);
    if (owner && owner !== me.user.id) {
      const pending = await this.d.pendingCount();
      if (pending > 0 && !opts.discardOthers) {
        await this.d.api.logout();
        return { ok: false, reason: 'OTHER_USER_PENDING', pending };
      }
      await this.wipeData(); // yeni kişinin token'ları korunur

    }
    await this.d.db.setMeta(META.owner, me.user.id);
    await this.d.db.setMeta(ME_KEY, JSON.stringify(me));
    this.set({ status: 'signedIn', me, side: await this.savedSide(me), offline: false });
    return { ok: true, mustChangePassword: r.mustChangePassword };
  }

  async setSide(side: Side) {
    if (this.st.status !== 'signedIn') return;
    await this.d.db.setMeta(SIDE_KEY, side);
    this.set({ ...this.st, side });
  }

  /** Kişi bilgisini yeniler (dil, izin değişikliği). */
  async reloadMe() {
    if (this.st.status !== 'signedIn') return;
    const me = await this.d.api.get<Me>('/me');
    await this.d.db.setMeta(ME_KEY, JSON.stringify(me));
    this.set({ status: 'signedIn', me, side: await this.savedSide(me), offline: false });
  }

  /**
   * Çıkış: bekleyen kayıt varsa `force` olmadan çıkmaz ve sayıyı döner (ekran ikinci onay ister).
   * Çıkışta cihaz kaydı kapatılır, sunucu oturumu kapanır ve telefondaki iş verisi silinir.
   */
  async logout(opts: { force?: boolean } = {}): Promise<{ done: boolean; pending: number }> {
    const pending = await this.d.pendingCount();
    if (pending > 0 && !opts.force) return { done: false, pending };
    await this.d.unregisterDevice?.().catch(() => undefined);
    await this.d.api.logout();
    await this.wipeLocal();
    this.set({ status: 'signedOut', reason: 'logout' });
    return { done: true, pending };
  }

  /** Süresi dolan oturum: yalnız giriş ekranı; veri SİLİNMEZ (aynı kişi girince kuyruk devam eder). */
  async expired() {
    this.set({ status: 'signedOut', reason: 'expired' });
  }

  /** 401 SESSION_WIPE: telefondaki iş verisi silinir (tek seferlik; aynı anda gelen çağrılar birleşir). */
  wipe(): Promise<void> {
    this.wiping ??= (async () => {
      await this.wipeLocal();
      this.set({ status: 'signedOut', reason: 'wiped' });
    })().finally(() => {
      this.wiping = null;
    });
    return this.wiping;
  }

  private async wipeLocal() {
    await this.d.api.forget();
    await this.wipeData();
  }

  private async wipeData() {
    await this.d.db.wipe();
    await this.d.files.wipeAll();
    await this.d.onWiped?.();
  }
}
