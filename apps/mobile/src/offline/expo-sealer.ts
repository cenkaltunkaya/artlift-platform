import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import { KV } from '../lib/kv-keys';
import type { Sealer } from './sealed-db';

type KeyStore = { get(key: string): Promise<string | null>; set(key: string, value: string | null): Promise<void> };

/**
 * AES-256-GCM (expo-crypto'nun yerel uygulaması). Anahtar ilk kullanımda üretilir ve yalnız güvenli depoda durur. Anahtar
 * güvenli depoya yazılıp geri okunamıyorsa kullanılmaz (bir sonraki açılışta açılamayacak veri üretilmesin).
 */
export class ExpoSealer implements Sealer {
  private key: Promise<AESEncryptionKey> | null = null;

  constructor(private readonly store: KeyStore) {}

  private load(): Promise<AESEncryptionKey> {
    this.key ??= this.read().catch((e: unknown) => {
      this.key = null; // telefon henüz açılmamış olabilir: sonraki denemede yeniden okunur
      throw e;
    });
    return this.key;
  }

  private async read(): Promise<AESEncryptionKey> {
    const saved = await this.store.get(KV.dataKey);
    if (saved) return AESEncryptionKey.import(saved, 'base64');
    const fresh = await (await AESEncryptionKey.generate()).encoded('base64');
    await this.store.set(KV.dataKey, fresh);
    if ((await this.store.get(KV.dataKey)) !== fresh) throw new Error('data key not persisted');
    return AESEncryptionKey.import(fresh, 'base64');
  }

  async seal(text: string) {
    const sealed = await aesEncryptAsync(new TextEncoder().encode(text), await this.load());
    return sealed.combined('base64');
  }

  async open(sealed: string) {
    const bytes = await aesDecryptAsync(AESSealedData.fromCombined(sealed), await this.load(), { output: 'bytes' });
    return new TextDecoder().decode(bytes);
  }
}
