import { toBase64 } from '../lib/signature-png';
import type { FileStore } from './types';

/** Web ön izlemesi ve testler: dosya alanı yok, adres olduğu gibi tutulur. */
export class MemoryFileStore implements FileStore {
  readonly kept = new Map<string, string[]>();
  async keep(clientId: string, srcUri: string, _name?: string) {
    this.kept.set(clientId, [...(this.kept.get(clientId) ?? []), srcUri]);
    return srcUri;
  }
  /** Web ön izlemesi: veri adresi (gönderimde `fetch` ile okunur). */
  async writeBytes(clientId: string, _name: string, bytes: Uint8Array) {
    const uri = `data:image/png;base64,${toBase64(bytes)}`;
    this.kept.set(clientId, [...(this.kept.get(clientId) ?? []), uri]);
    return uri;
  }
  async remove(clientId: string) {
    this.kept.delete(clientId);
  }
  async removeFile(uri: string) {
    for (const [k, v] of this.kept) this.kept.set(k, v.filter((u) => u !== uri));
  }
  async wipeAll() {
    this.kept.clear();
  }
}
