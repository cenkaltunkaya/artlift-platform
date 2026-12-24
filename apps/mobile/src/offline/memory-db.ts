import type { LocalDb, OutboxItem, OutboxStatus } from './types';

/**
 * Bellekte yerel veritabanı: testlerde ve web ön izlemesinde (expo-sqlite web'de ek sunucu başlığı ister).
 * `persist` verilirse her değişiklikte anlık görüntü yazılır (web'de localStorage).
 */
export class MemoryDb implements LocalDb {
  private meta = new Map<string, string>();
  private outbox = new Map<string, OutboxItem>();
  private seq = 0;

  constructor(private readonly persist?: { load(): string | null; save(v: string): void }) {
    const raw = persist?.load();
    if (raw) {
      try {
        const s = JSON.parse(raw) as { meta: [string, string][]; outbox: OutboxItem[]; seq: number };
        this.meta = new Map(s.meta);
        this.outbox = new Map(s.outbox.map((o) => [o.clientId, o]));
        this.seq = s.seq;
      } catch {
        /* bozuk anlık görüntü: boş başla */
      }
    }
  }

  private save() {
    this.persist?.save(JSON.stringify({ meta: [...this.meta], outbox: [...this.outbox.values()], seq: this.seq }));
  }

  async getMeta(key: string) {
    return this.meta.get(key) ?? null;
  }
  async setMeta(key: string, value: string | null) {
    if (value === null) this.meta.delete(key);
    else this.meta.set(key, value);
    this.save();
  }
  async listMeta(prefix: string) {
    return [...this.meta].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value }));
  }
  async outboxInsert(item: OutboxItem) {
    if (this.outbox.has(item.clientId)) throw new Error('duplicate clientId');
    this.outbox.set(item.clientId, { ...item });
    this.seq = Math.max(this.seq, item.seq);
    this.save();
  }
  async outboxList(statuses?: OutboxStatus[]) {
    return [...this.outbox.values()]
      .filter((o) => !statuses || statuses.includes(o.status))
      .sort((a, b) => a.seq - b.seq)
      .map((o) => ({ ...o }));
  }
  async outboxGet(clientId: string) {
    const o = this.outbox.get(clientId);
    return o ? { ...o } : null;
  }
  async outboxUpdate(clientId: string, patch: Partial<OutboxItem>) {
    const o = this.outbox.get(clientId);
    if (o) this.outbox.set(clientId, { ...o, ...patch, clientId });
    this.save();
  }
  async outboxDelete(clientId: string) {
    this.outbox.delete(clientId);
    this.save();
  }
  async outboxNextSeq() {
    return this.seq + 1;
  }
  async wipe() {
    this.meta.clear();
    this.outbox.clear();
    this.seq = 0;
    this.save();
  }
}
