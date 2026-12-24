import { Inject, Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { ENV, type Env } from '../config/env.js';

/**
 * Dosya deposu. Şimdilik yerel disk; canlıda aynı arayüzle S3 uyumlu sürücü (MinIO vb.) kullanılacak.
 */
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
}
