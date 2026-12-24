/**
 * Denetim 24.12.2026, mimari-09: ağır raporlar için eşzamanlılık sınırı.
 *
 * Arıza süreleri, kârlılık, teklif dönüşümü, ay özeti gibi raporlar dönemin kayıtlarını belleğe alıp orada hesaplar ve
 * her şey tek API sürecinde çalışır. Aynı anda birkaç kişi geniş dönemli rapor açarsa bellek ve veritabanı bağlantıları
 * raporlara gider, programı kullanan herkes yavaşlar. Bu kapı aynı anda en çok `limit` ağır raporun hesaplanmasına izin
 * verir; fazlası sıraya girer ve öndeki bitince çalışır (istek reddedilmez, yalnız bekler). Sonuç ve hata aynen döner.
 */
export class ReportGate {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      // Sırada bekleyen varsa yer ona devredilir (sayaç değişmez); yoksa yer boşalır.
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }

  get stats() {
    return { active: this.active, waiting: this.waiting.length };
  }
}

/** Süreç genelinde tek kapı: aynı anda en çok 2 ağır rapor. */
export const HEAVY_REPORT_LIMIT = 2;
export const heavyReports = new ReportGate(HEAVY_REPORT_LIMIT);
