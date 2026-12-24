import type { LocalDb, OutboxItem, OutboxStatus } from './types';

/**
 * guvenlik-27 (24.12.2026 denetim) — telefondaki müşteri/iş kopyasının şifrelenmesi. Anahtar cihazın güvenli deposunda
 * (Keychain / Keystore), şifre AES-256-GCM (`expo-sealer.ts`, yeni yerel modül yok).
 *
 * YALNIZ saha paketi şifrelenir: müşteri adı, adres, yönetici telefonu ve bakiye oradadır ve SUNUCUDAN yeniden indirilebilir.
 * Anahtar kaybolursa (Keystore bozulması, telefon sıfırlama) paket okunamaz sayılır ve yeniden iner; hiçbir emek kaybolmaz.
 * Gönderilmemiş kayıtlar (`outbox`) ve yarım formlar (`draft:`) bilerek şifrelenmez: anahtar kaybında geri getirilemezlerdi.
 * Onlar gönderilince/oturum kapanınca silinir ve Android yedeğine girmez (`allowBackup: false`).
 */
export interface Sealer {
  seal(text: string): Promise<string>;
  /** Anahtar yanlışsa ya da veri bozuksa fırlatır. */
  open(sealed: string): Promise<string>;
}

export const SEALED_META_KEYS: readonly string[] = ['field.package'];
export const SEAL_PREFIX = 'enc1:';

export class SealedDb implements LocalDb {
  constructor(
    private readonly inner: LocalDb,
    private readonly sealer: Sealer,
  ) {}

  /**
   * Eski sürümün şifresiz bıraktığı kopyayı yerinde şifreler. Şifreli hâli geri açılıp aynı olduğu görülmeden eskisi
   * değiştirilmez; hata olursa eski kopya durur ve sonraki açılışta yeniden denenir. Şifrelenen kayıt sayısını döner.
   */
  async migrate(): Promise<number> {
    let done = 0;
    for (const key of SEALED_META_KEYS) {
      try {
        const cur = await this.inner.getMeta(key);
        if (cur === null || cur.startsWith(SEAL_PREFIX)) continue;
        const sealed = await this.sealer.seal(cur);
        if ((await this.sealer.open(sealed)) !== cur) continue;
        await this.inner.setMeta(key, SEAL_PREFIX + sealed);
        done++;
      } catch {
        /* şifresiz kopya okunmaya devam eder */
      }
    }
    return done;
  }

  private async reveal(raw: string | null): Promise<string | null> {
    if (raw === null || !raw.startsWith(SEAL_PREFIX)) return raw;
    try {
      return await this.sealer.open(raw.slice(SEAL_PREFIX.length));
    } catch {
      return null; // anahtar yok/değişmiş: paket yokmuş gibi davranılır, ETag'siz yeniden indirilir
    }
  }

  async getMeta(key: string) {
    return this.reveal(await this.inner.getMeta(key));
  }
  async setMeta(key: string, value: string | null) {
    if (value === null || !SEALED_META_KEYS.includes(key)) return this.inner.setMeta(key, value);
    let stored = value;
    try {
      stored = SEAL_PREFIX + (await this.sealer.seal(value));
    } catch {
      /* şifreleme o an çalışmıyorsa çevrimdışı çalışma durmaz; sonraki açılışta `migrate` şifreler */
    }
    await this.inner.setMeta(key, stored);
  }
  async listMeta(prefix: string) {
    const out: { key: string; value: string }[] = [];
    for (const r of await this.inner.listMeta(prefix)) {
      const value = await this.reveal(r.value);
      if (value !== null) out.push({ key: r.key, value });
    }
    return out;
  }

  outboxInsert(item: OutboxItem) {
    return this.inner.outboxInsert(item);
  }
  outboxList(statuses?: OutboxStatus[]) {
    return this.inner.outboxList(statuses);
  }
  outboxGet(clientId: string) {
    return this.inner.outboxGet(clientId);
  }
  outboxUpdate(clientId: string, patch: Partial<OutboxItem>) {
    return this.inner.outboxUpdate(clientId, patch);
  }
  outboxDelete(clientId: string) {
    return this.inner.outboxDelete(clientId);
  }
  outboxNextSeq() {
    return this.inner.outboxNextSeq();
  }
  wipe() {
    return this.inner.wipe();
  }
}
