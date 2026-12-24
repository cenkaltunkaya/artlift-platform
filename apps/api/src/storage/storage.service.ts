import { Inject, Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { ENV, type Env } from '../config/env.js';

/**
 * Dosya deposu: sunucunun yerel diski (`STORAGE_DIR`; karar: docs/adr/0007). Anahtar biçimi `<firma kimliği>/<klasör>/…`.
 * Arayüz dardır (put/read/remove); ileride S3 uyumlu bir sürücü gerekirse yalnız bu sınıf değişir.
 */
/** Sahipsiz bulunan dosyaların taşındığı karantina klasörü (depo kökünde; firma klasörü değildir). */
export const QUARANTINE_DIR = '_sahipsiz';

export interface StoredObject {
  key: string;
  size: number;
  mtimeMs: number;
}
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    this.root = resolve(env.STORAGE_DIR);
  }

  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root)) throw new Error('Geçersiz dosya anahtarı');
    return p;
  }

  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data);
  }

  /**
   * Veritabanı işlemiyle birlikte dosya yazan akışlar için (denetim 24.12.2026, backend-para-21): `run` hata verirse
   * (işlem geri alınırsa) bu çağrıda yazılan dosyalar silinir; kaydı olmayan dosya diskte çöp olarak kalmaz.
   */
  async withCleanup<T>(run: (put: (key: string, data: Buffer) => Promise<void>) => Promise<T>): Promise<T> {
    const written: string[] = [];
    try {
      return await run(async (key, data) => {
        written.push(key);
        await this.put(key, data);
      });
    } catch (e) {
      for (const key of written) await this.remove(key).catch(() => undefined);
      throw e;
    }
  }

  read(key: string): Readable {
    return createReadStream(this.path(key));
  }

  /** Süresi dolan geçici dosyayı siler (Aşama 13: arka planda hazırlanan rapor dosyaları 7 gün sonra). Yoksa sessiz geçer. */
  async remove(key: string) {
    try {
      await unlink(this.path(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }

  /** `prefix` klasörü altındaki bütün dosyalar (alt klasörlerle). Klasör yoksa boş liste. */
  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    const walk = async (rel: string) => {
      let entries;
      try {
        entries = await readdir(this.path(rel), { withFileTypes: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw e;
      }
      for (const e of entries) {
        const key = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(key);
        else if (e.isFile()) {
          const st = await stat(this.path(key));
          out.push({ key, size: st.size, mtimeMs: st.mtimeMs });
        }
      }
    };
    await walk(prefix.replace(/\/+$/, ''));
    return out;
  }

  /** Dosyayı silmeden karantinaya taşır (`_sahipsiz/<anahtar>`); geri almak için dosya eski yerine taşınır. */
  async quarantine(key: string) {
    const target = this.path(`${QUARANTINE_DIR}/${key}`);
    await mkdir(dirname(target), { recursive: true });
    await rename(this.path(key), target);
  }

  /** Karantinada `olderThanMs`'ten uzun süredir duran dosyaları kalıcı siler; silinen dosya sayısını döner. */
  async purgeQuarantine(olderThanMs: number, now = Date.now()): Promise<number> {
    let n = 0;
    for (const f of await this.list(QUARANTINE_DIR)) {
      // Taşıma (rename) değişiklik zamanını korur; karantinaya giriş anı için ctime'a bakılır.
      const st = await stat(this.path(f.key));
      if (now - st.ctimeMs < olderThanMs) continue;
      await rm(this.path(f.key), { force: true });
      n++;
    }
    return n;
  }
}
