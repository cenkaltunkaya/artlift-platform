# ADR-0013: Cari hesap birimidir; tek apartmanda bina gizlenir, yönetim şirketi bağlı carilerle kurulur

- Tarih: 26.12.2026 · Durum: Kabul (1. parça uygulandı; yönetim şirketi bağı sırada)
- Ayrıntı: `docs/01-gereksinimler.md` "Tek apartmanda bina katmanı gizlenir; yönetim şirketi"

## Bağlam
Kayıt yapısı `Cari → Bina → Asansör`. Tek bloklu apartmanda cari ile bina aynı addır; kullanıcı aynı şeyi iki kez girer. Proje sahibi ayrıca apartman yönetim şirketlerini tek çatı altında görmek, ama her binanın hesabını ayrı tutmak istedi ("şirket → bina → asansör, her binanın carisi ayrı").

## Karar
- **Cari hesap birimi olarak kalır.** Bakiye, hareket, tahsilat, sözleşme, teklif, vergi bilgisi ve BAYT cari kodu caridedir; hesap binaya indirilmez.
- **Bina tablosu kalır, tek binalı caride ekranda gizlenir.** Gizleme türetilmiş kuraldır (etkin bina sayısı ≤ 1); yeni sütun yoktur. Bina, ilk asansör eklenirken sunucuda kendiliğinden açılır (`POST /customers/:id/elevators`). Konum, bölge, yönetici ve sakin ayarı binada durur.
- **Yönetim şirketi ayrı caridir; yönettiği apartmanlar ona bağlı carilerdir** (`customer.is_management_company`, `customer.parent_customer_id`, tek seviye). Portal kapsamı tek yardımcıyla genişletilir: cari ataması → o cari + bağlı carileri; bina ataması yukarı yalnız kendi carisine çıkar, şirkete tırmanmaz.

## Değerlendirilen seçenek: hesabı binaya indirmek
`account_entry.building_id` ile bina bazlı bakiye. Reddedildi: tahsilat, online ödeme, mahsup, sözleşme, açılış fişi, yaşlandırma, hatırlatma ve BAYT aktarımı cari bazlıdır; para tarafının tamamı ve geçmiş kayıtların dağıtımı gerekir. Ortak hesaplı çok bloklu site (23.12.2026 kararı) ile çelişen ikinci bir bakiye kuralı doğar.

## Sonuçlar
- (+) Para koduna dokunulmaz; apartman yönetim şirketi değiştirince hesabı ve geçmişi kendisinde kalır, yalnız bağ değişir.
- (+) Tek apartman 2 ekranda girilir; çok bloklu site ve mevcut veriler aynen çalışır, veri geçişi gerekmez.
- (−) "Bina" iki anlamda görünür: aynı carinin bloğu ve yönetim şirketinin yönettiği (kendi carisi olan) bina. Ekranda ilki "Blok", ikincisi "Bina" diye adlandırılır.
- (−) Bina başka cariye taşınınca eski iş emri/teklif/hareketlerdeki cari eski caride kalır (mevcut davranış; ayrı iş).
