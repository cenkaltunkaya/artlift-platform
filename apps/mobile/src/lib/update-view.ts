/**
 * mobil-20 — "güncelleme" ekranında ne gösterilecek (saf; testli).
 * - Zorunlu (sunucu 426 / en düşük sürümün altı): başlık "gerekli", "sonra" yok.
 * - İsteğe bağlı (yeni sürüm var ama bu sürüm destekleniyor): ayrı metin, "Sonra" ile geri dönülür.
 * - Mağaza adresi sunucu ayarında boşsa düğme yerine "mağazada aratın" yazısı çıkar (kullanıcı çaresiz kalmaz).
 * - Bekleyen gönderimler düğmesi yalnız saha tarafında (müşterinin ve ofisin öyle bir ekranı yok).
 */
export interface UpdateView {
  mode: 'required' | 'optional';
  storeUrl: string | null;
  canLater: boolean;
  showMinVersion: boolean;
  showOutbox: boolean;
}

export function updateView(a: { required: { minVersion?: string | null; storeUrl?: string | null } | null; optionalStoreUrl?: string | null; signedIn: boolean; side: string | null | undefined }): UpdateView {
  const required = !!a.required;
  const url = (required ? a.required?.storeUrl : a.optionalStoreUrl) || a.optionalStoreUrl || '';
  return {
    mode: required ? 'required' : 'optional',
    storeUrl: /^(https?|itms-apps|market):\/\//i.test(url) ? url : null,
    canLater: !required,
    showMinVersion: required && !!a.required?.minVersion,
    showOutbox: a.signedIn && a.side === 'field',
  };
}
