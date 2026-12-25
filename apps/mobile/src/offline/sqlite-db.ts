import * as SQLite from 'expo-sqlite';
import type { LocalDb, OutboxItem, OutboxStatus } from './types';

/**
 * Telefondaki SQLite veritabanı (expo-sqlite). Uygulama güncellemesi veritabanını silmez; şema değişikliği aşağıdaki
 * sürüm numaralı geçişlerle yapılır (mimari M.3). Yeni geçiş eklerken listenin SONUNA ekleyin, eskileri değiştirmeyin.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS outbox (
     client_id TEXT PRIMARY KEY NOT NULL,
     seq INTEGER NOT NULL,
     status TEXT NOT NULL,
     created_at TEXT NOT NULL,
     item TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS outbox_seq ON outbox (seq);`,
];

type Row = { item: string };

export class SqliteDb implements LocalDb {
  private constructor(private readonly db: SQLite.SQLiteDatabase) {}

  static async open(name = 'artlift.db'): Promise<SqliteDb> {
    const db = await SQLite.openDatabaseAsync(name);
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;');
    const v = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
    for (let i = v; i < MIGRATIONS.length; i++) {
      await db.withTransactionAsync(async () => {
        await db.execAsync(MIGRATIONS[i]!);
        await db.execAsync(`PRAGMA user_version = ${i + 1}`);
      });
    }
    return new SqliteDb(db);
  }

  /** guvenlik-27: üzerine yazılan şifresiz kopyanın boş sayfalarda ve günlük dosyasında (WAL) kalan izini temizler. */
  async scrub() {
    await this.db.execAsync('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  async getMeta(key: string) {
    return (await this.db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key))?.value ?? null;
  }
  async setMeta(key: string, value: string | null) {
    if (value === null) await this.db.runAsync('DELETE FROM meta WHERE key = ?', key);
    else await this.db.runAsync('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, value);
  }
  async listMeta(prefix: string) {
    // LIKE joker karakterleri kaçırılır (anahtar öneki sabit metindir).
    const like = `${prefix.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    return this.db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE ? ESCAPE '\\'", like);
  }
  async outboxInsert(item: OutboxItem) {
    await this.db.runAsync(
      'INSERT INTO outbox (client_id, seq, status, created_at, item) VALUES (?, ?, ?, ?, ?)',
      item.clientId,
      item.seq,
      item.status,
      item.createdAt,
      JSON.stringify(item),
    );
  }
  async outboxList(statuses?: OutboxStatus[]) {
    const rows = statuses?.length
      ? await this.db.getAllAsync<Row>(
          `SELECT item FROM outbox WHERE status IN (${statuses.map(() => '?').join(',')}) ORDER BY seq`,
          ...statuses,
        )
      : await this.db.getAllAsync<Row>('SELECT item FROM outbox ORDER BY seq');
    return rows.map((r) => JSON.parse(r.item) as OutboxItem);
  }
  async outboxGet(clientId: string) {
    const r = await this.db.getFirstAsync<Row>('SELECT item FROM outbox WHERE client_id = ?', clientId);
    return r ? (JSON.parse(r.item) as OutboxItem) : null;
  }
  async outboxUpdate(clientId: string, patch: Partial<OutboxItem>) {
    const cur = await this.outboxGet(clientId);
    if (!cur) return;
    const next = { ...cur, ...patch, clientId };
    await this.db.runAsync('UPDATE outbox SET status = ?, item = ? WHERE client_id = ?', next.status, JSON.stringify(next), clientId);
  }
  async outboxDelete(clientId: string) {
    await this.db.runAsync('DELETE FROM outbox WHERE client_id = ?', clientId);
  }
  async outboxNextSeq() {
    const r = await this.db.getFirstAsync<{ m: number | null }>('SELECT MAX(seq) AS m FROM outbox');
    return (r?.m ?? 0) + 1;
  }
  async wipe() {
    await this.db.withTransactionAsync(async () => {
      await this.db.execAsync('DELETE FROM outbox; DELETE FROM meta;');
    });
  }
}
