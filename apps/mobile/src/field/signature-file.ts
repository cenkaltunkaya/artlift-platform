import { hasInk, signatureToPng, type Signature } from '../lib/signature-png';
import type { FileStore, OutboxFile } from '../offline/types';

/** "Tamamla"da imzayı PNG dosyası olarak kuyruk klasörüne yazar (alan adı sunucudaki gibi `signature`). İmza yoksa null. */
export async function signatureFile(files: FileStore, clientId: string, sig: Signature | null | undefined): Promise<OutboxFile | null> {
  if (!hasInk(sig)) return null;
  const name = `imza-${Date.now()}.png`;
  const uri = await files.writeBytes(clientId, name, signatureToPng(sig));
  return { field: 'signature', uri, name, type: 'image/png' };
}
