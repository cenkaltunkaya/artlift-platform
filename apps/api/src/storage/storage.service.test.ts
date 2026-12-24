import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { StorageService } from './storage.service.js';

/** Denetim 24.12.2026, backend-para-21: veritabanı işlemi hata verirse yazılan dosya diskte çöp kalmamalı. */
const dir = mkdtempSync(join(tmpdir(), 'artlift-storage-'));
const storage = new StorageService({ STORAGE_DIR: dir } as Env);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('StorageService.withCleanup', () => {
  it('işlem başarılıysa dosya kalır', async () => {
    const out = await storage.withCleanup(async (put) => {
      await put('t1/a.txt', Buffer.from('a'));
      return 7;
    });
    expect(out).toBe(7);
    expect(existsSync(join(dir, 't1/a.txt'))).toBe(true);
  });

  it('işlem hata verirse bu çağrıda yazılan dosyalar silinir, öncekilere dokunulmaz; hata aynen yükselir', async () => {
    await expect(
      storage.withCleanup(async (put) => {
        await put('t1/b.txt', Buffer.from('b'));
        await put('t1/c.txt', Buffer.from('c'));
        throw new Error('işlem geri alındı');
      }),
    ).rejects.toThrow('işlem geri alındı');
    expect(existsSync(join(dir, 't1/b.txt'))).toBe(false);
    expect(existsSync(join(dir, 't1/c.txt'))).toBe(false);
    expect(existsSync(join(dir, 't1/a.txt'))).toBe(true);
  });
});
