/** Güvenli depodaki küçük değerlerin adları (yerel modül içermez; testlerde de kullanılır). */
export const KV = {
  refresh: 'artlift.refresh',
  installationId: 'artlift.installation',
  locale: 'artlift.locale',
  /** mobil-24: dil bu telefonda değişti, hesaba henüz yazılamadı ('1'). */
  localeDirty: 'artlift.localeDirty',
  biometric: 'artlift.biometric',
  colorScheme: 'artlift.colorScheme',
  /** guvenlik-27: telefondaki saha paketinin şifre anahtarı (yalnız güvenli depoda). */
  dataKey: 'artlift.dataKey',
} as const;
