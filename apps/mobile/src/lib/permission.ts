/**
 * 24.12.2026 denetim (mobil-11) — izin reddi için ortak kalıp (kamera, konum). Saf modül.
 * İzin bir kez "İzin verme" denince sistem artık soru penceresini göstermez (`canAskAgain: false`); o durumda "İzin ver"
 * düğmesi işe yaramaz, kişi telefonun Ayarlar'ına yönlendirilmelidir.
 */
export type PermissionStep = 'GRANTED' | 'ASK' | 'SETTINGS';

export function permissionStep(p: { granted?: boolean; status?: string; canAskAgain?: boolean } | null | undefined): PermissionStep {
  if (!p) return 'ASK';
  if (p.granted || p.status === 'granted') return 'GRANTED';
  return p.canAskAgain === false ? 'SETTINGS' : 'ASK';
}

export type DeniedKind = 'camera' | 'location';
type Handler = (kind: DeniedKind) => void;
let handler: Handler | null = null;
const denied = new Set<DeniedKind>();

/** Kök bileşen kaydeder: izin kalıcı reddedildiğinde açık mesaj + "Ayarları aç" gösterir. */
export function setPermissionDeniedHandler(h: Handler | null) {
  handler = h;
}

/** İzin gerektiren bir işlem izin yüzünden yapılamadı. `prompt`: kullanıcı bir düğmeye bastıysa mesaj göster. */
export function notePermission(kind: DeniedKind, isDenied: boolean, prompt = false) {
  if (isDenied) denied.add(kind);
  else denied.delete(kind);
  if (isDenied && prompt) handler?.(kind);
}

/** Son denemede izin yoktu mu (ör. "konum alınamadı" yazısının yanında "Ayarları aç" göstermek için). */
export const permissionDenied = (kind: DeniedKind) => denied.has(kind);
