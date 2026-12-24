import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
// Uygulamanın gerçek şifreleme kodu, expo-crypto'nun web (WebCrypto) uygulamasıyla sınanır; telefonda aynı arayüz yereldir.
vi.mock('expo-crypto', async () => {
  const m = (await import('../../node_modules/expo-crypto/build/aes/ExpoCryptoAES.web.js' as string)) as { default: Record<string, unknown> & { encryptAsync: Function; decryptAsync: Function } };
  const n = m.default;
  return { AESEncryptionKey: n.EncryptionKey, AESSealedData: n.SealedData, aesEncryptAsync: (...a: unknown[]) => n.encryptAsync(...a), aesDecryptAsync: (...a: unknown[]) => n.decryptAsync(...a) };
});
vi.mock('expo', () => ({ NativeModule: class {}, CodedError: class extends Error {}, registerWebModule: (C: new () => unknown) => new C() }));

import { json, makeApi } from '../test/fakes';
import { ExpoSealer } from './expo-sealer';
import { MemoryDb } from './memory-db';
import { SEAL_PREFIX, SealedDb, type Sealer } from './sealed-db';
import { FieldSync, META } from './sync';
import type { OutboxItem } from './types';

const nodeSealer = (key = randomBytes(32)): Sealer => ({
  async seal(t) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    return Buffer.concat([iv, c.update(t, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
  },
  async open(s) {
    const b = Buffer.from(s, 'base64');
    const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
  },
});
const PKG = JSON.stringify({ buildings: [{ name: 'Yeşilvadi Çınar', managerPhone: '+905321112233' }] });
const item = { clientId: 'c1', seq: 1, status: 'PENDING', body: { note: 'gönderilmemiş' }, createdAt: '2026-12-24T08:00:00Z', files: [] } as unknown as OutboxItem;

async function oldPhone() {
  const inner = new MemoryDb();
  await inner.setMeta(META.package, PKG);
  await inner.setMeta(META.packageEtag, 'W/"1"');
  await inner.setMeta('draft:maintenance:m1', '{"note":"yarım"}');
  await inner.outboxInsert(item);
  return inner;
}

describe('guvenlik-27 — telefondaki müşteri kopyası şifreli', () => {
  it('eski şifresiz kopya yerinde şifrelenir; kuyruk ve yarım form aynen kalır; ikinci açılışta iş yapılmaz', async () => {
    const inner = await oldPhone();
    const db = new SealedDb(inner, nodeSealer());
    expect(await db.migrate()).toBe(1);
    const raw = (await inner.getMeta(META.package))!;
    expect(raw.startsWith(SEAL_PREFIX)).toBe(true);
    expect(raw).not.toContain('905321112233');
    expect(await db.getMeta(META.package)).toBe(PKG);
    expect(await db.outboxList()).toEqual([item]);
    expect(await db.listMeta('draft:')).toEqual([{ key: 'draft:maintenance:m1', value: '{"note":"yarım"}' }]);
    expect(await db.migrate()).toBe(0);
  });

  it('şifreleme çalışmazsa eski kopya durur, çevrimdışı çalışma sürer; sonraki açılışta şifrelenir', async () => {
    const inner = await oldPhone();
    const broken: Sealer = { seal: () => Promise.reject(new Error('locked')), open: () => Promise.reject(new Error('locked')) };
    const db = new SealedDb(inner, broken);
    expect(await db.migrate()).toBe(0);
    expect(await db.getMeta(META.package)).toBe(PKG);
    await db.setMeta(META.package, PKG);
    expect(await new SealedDb(inner, nodeSealer()).migrate()).toBe(1);
  });

  it('geri açılamayan şifre eskisinin yerine yazılmaz', async () => {
    const inner = await oldPhone();
    const s = nodeSealer();
    expect(await new SealedDb(inner, { seal: s.seal, open: async () => 'başka' }).migrate()).toBe(0);
    expect(await inner.getMeta(META.package)).toBe(PKG);
  });

  it('anahtar kaybolursa gönderilmemiş kayıt ve yarım form DURUR; paket sunucudan ETag olmadan yeniden iner', async () => {
    const inner = await oldPhone();
    await new SealedDb(inner, nodeSealer()).migrate();
    const db = new SealedDb(inner, nodeSealer()); // başka anahtar
    expect(await db.getMeta(META.package)).toBeNull();
    expect(await db.outboxList(['PENDING'])).toEqual([item]);
    expect(await db.getMeta('draft:maintenance:m1')).toBe('{"note":"yarım"}');
    const { api, calls } = makeApi(() => json(200, JSON.parse(PKG), { etag: 'W/"2"' }));
    api.setAccessToken('t');
    const sync = new FieldSync(api, db);
    expect(await sync.refresh()).toBe('UPDATED');
    expect(calls[0]!.headers['if-none-match']).toBeUndefined();
    expect(await sync.getPackage()).toEqual(JSON.parse(PKG));
  });

  it('gerçek şifreleyici: anahtar güvenli depoda bir kez üretilir, yeniden açılışta aynı veri okunur', async () => {
    const m = new Map<string, string>();
    const store = { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string | null) => void (v === null ? m.delete(k) : m.set(k, v)) };
    const sealed = await new ExpoSealer(store).seal(PKG);
    expect(Buffer.from([...m.values()][0]!, 'base64')).toHaveLength(32);
    expect(await new ExpoSealer(store).open(sealed)).toBe(PKG);
    m.clear();
    await expect(new ExpoSealer(store).open(sealed)).rejects.toBeTruthy();
  });

  it('anahtar güvenli depoya yazılamıyorsa kullanılmaz; kilit açılınca yeniden denenir', async () => {
    let locked = true;
    const m = new Map<string, string>();
    const store = {
      get: async (k: string) => m.get(k) ?? null,
      set: async (k: string, v: string | null) => {
        if (!locked && v) m.set(k, v);
      },
    };
    const s = new ExpoSealer(store);
    await expect(s.seal('x')).rejects.toThrow('data key not persisted');
    locked = false;
    expect(await s.open(await s.seal('ığüşöç'))).toBe('ığüşöç');
  });
});
