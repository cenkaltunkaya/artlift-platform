/**
 * Menüde kendi maddesi olmayan, bir "merkez" sayfadan açılan alt sayfalar ve sabit üst sayfaları (Cenk 23.12, iPhone:
 * "Ayarlar'dan Roller ve yetkiler'e girdim, geri Ayarlar'a dönemedim; soldan çekme de çalışmadı").
 * Bu sayfalar kendi BackLink'ini koymasa da telefonda üst çubukta "‹ Ayarlar" gibi bir geri düğmesi alır ve soldan
 * çekme çalışır. Hedef yine gezinme yığınından gelir (lib/nav-stack.ts: gelinen yere); doğrudan adresle açılınca
 * buradaki üst sayfaya döner. Sayfanın kendi BackLink'i varsa o geçerlidir.
 * Menü maddesi olan sayfalar (Silinenler, İşlem geçmişi, Kullanıcılar, Stok sayfaları vb.) menü sayfasıdır; listeye girmez.
 */
export type HubParent = { href: string; key: string };

const SETTINGS: HubParent = { href: '/settings', key: 'settings' };
const REPORTS: HubParent = { href: '/reports', key: 'reports' };
const APPROVALS: HubParent = { href: '/staff/approvals', key: 'staffApprovals' };
const HOME: HubParent = { href: '/', key: 'dashboard' };

const EXACT: Record<string, HubParent> = {
  // Ayarlar > Yönetim bağlantıları (settings/page.tsx AdminLinks)
  '/roles': SETTINGS,
  '/import': SETTINGS,
  '/account/opening': SETTINGS,
  '/system/backups': SETTINGS,
  '/system/data-cleanup': SETTINGS,
  '/system/diagnostics': SETTINGS,
  '/settings/message-templates': SETTINGS,
  '/settings/quick-menu': SETTINGS,
  // Onaylar kutusundan açılanlar
  '/field-unprocessed': APPROVALS,
  '/account-deletion-requests': APPROVALS,
  // Zilden açılır
  '/notifications': HOME,
};

/** Sayfanın sabit üst sayfası (menü sayfasıysa null). */
export function hubParent(pathname: string): HubParent | null {
  const exact = EXACT[pathname];
  if (exact) return exact;
  // Raporlar listesinden açılan her rapor (Yönetim paneli Raporlar'ın sekmesidir, alt sayfa değildir).
  if (/^\/reports\/[^/]+$/.test(pathname) && pathname !== '/reports/dashboard') return REPORTS;
  return null;
}
