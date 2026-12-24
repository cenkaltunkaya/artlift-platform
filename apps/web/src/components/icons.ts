import { ClipboardCheck, createLucideIcon, Siren, TriangleAlert, UserRound, Wrench, type LucideIcon } from 'lucide-react';

/**
 * Simge sözlüğü (denetim 24.12.2026, gorsel-10): her kavramın tek simgesi vardır. Menü, ana sayfa kısayolları, alt
 * sekmeler, arama ve sayfa başlıkları simgeyi buradan alır; aynı kavram bir yerde siren başka yerde üçgen olmaz.
 *
 * - Arıza = uyarı üçgeni. Siren YALNIZ "içeride mahsur kalma" içindir (acil durum).
 * - Bakım = anahtar.
 * - Asansör = kabin kapısı (boş durum çizimleriyle aynı aile); tablolardaki "sırala" okuyla karışmaz.
 * - Profil = kişi. "Benim işlerim" = onaylı liste.
 */

/** Asansör: iki kanatlı kabin kapısı, kanatlarda açılma okları. Lucide çizgi diliyle (24 px, 2 px çizgi, yuvarlak uç). */
export const ElevatorIcon: LucideIcon = createLucideIcon('ElevatorDoor', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', key: 'frame' }],
  ['path', { d: 'M12 3v18', key: 'door' }],
  ['path', { d: 'm8.5 9.5-2 2.5 2 2.5', key: 'left' }],
  ['path', { d: 'm15.5 9.5 2 2.5-2 2.5', key: 'right' }],
]);

export const FaultIcon: LucideIcon = TriangleAlert;
export const TrappedIcon: LucideIcon = Siren;
export const MaintenanceIcon: LucideIcon = Wrench;
export const ProfileIcon: LucideIcon = UserRound;
export const MyWorkIcon: LucideIcon = ClipboardCheck;
