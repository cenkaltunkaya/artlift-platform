import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { notePermission } from '../lib/permission';
import type { FileStore, OutboxFile } from '../offline/types';

/**
 * Fotoğraf: kamera → en uzun kenar 1600 px JPEG (web'le aynı) → `outbox/<clientId>/` (galeriye YAZILMAZ).
 * İzin verilmezse null (kullanıcıya "Ayarları aç" seçenekli mesaj gösterilir); vazgeçilirse de null.
 */
export async function takePhoto(files: FileStore, clientId: string, field: string, index: number): Promise<OutboxFile | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  // mobil-11: izin yoksa düğme sessiz kalmaz; açık mesaj + "Ayarları aç" gösterilir.
  notePermission('camera', !perm.granted, true);
  if (!perm.granted) return null;
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9, exif: false, allowsEditing: false });
  if (r.canceled || !r.assets[0]) return null;
  const a = r.assets[0];
  const long = Math.max(a.width || 0, a.height || 0);
  const ctx = ImageManipulator.manipulate(a.uri);
  if (long > 1600) ctx.resize(a.width >= a.height ? { width: 1600 } : { height: 1600 });
  const img = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const name = `${field}-${index + 1}-${Date.now()}.jpg`;
  const uri = await files.keep(clientId, img.uri, name);
  return { field, uri, name, type: 'image/jpeg' };
}
