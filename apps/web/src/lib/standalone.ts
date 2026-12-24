/** Ana ekrana eklenmiş uygulama olarak mı açık (adres çubuğu ve sekme yok; yeni sekme düğmesiz bir sayfaya düşer). */
export const isStandalone = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
