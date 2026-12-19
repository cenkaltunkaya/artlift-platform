import { Directory, File, Paths } from 'expo-file-system';
import type { FileStore } from './types';

/**
 * Kuyruk dosyaları uygulamanın belge alanında: `outbox/<clientId>/`. Kamera görüntüsü galeriye YAZILMAZ (B.6).
 * Uygulama silinince veya SESSION_WIPE'ta bu klasör tamamen silinir.
 */
const root = () => new Directory(Paths.document, 'outbox');

export class ExpoFileStore implements FileStore {
  async keep(clientId: string, srcUri: string, name: string): Promise<string> {
    const dir = new Directory(root(), clientId);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const dest = new File(dir, name);
    if (dest.exists) dest.delete();
    const src = new File(srcUri);
    src.move(dest);
    return dest.uri;
  }
  async writeBytes(clientId: string, name: string, bytes: Uint8Array): Promise<string> {
    const dir = new Directory(root(), clientId);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const dest = new File(dir, name);
    if (dest.exists) dest.delete();
    dest.create();
    dest.write(bytes);
    return dest.uri;
  }
  async remove(clientId: string) {
    const dir = new Directory(root(), clientId);
    if (dir.exists) dir.delete();
  }
  async removeFile(uri: string) {
    const f = new File(uri);
    if (f.exists) f.delete();
  }
  async wipeAll() {
    const dir = root();
    if (dir.exists) dir.delete();
  }
}
