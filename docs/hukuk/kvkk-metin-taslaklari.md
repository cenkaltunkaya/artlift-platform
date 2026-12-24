# KVKK metin taslakları — AVUKAT İNCELEMESİ İÇİN (yayında DEĞİL)

> 24.12.2026 denetimi, madde guvenlik-08. Bu dosyadaki metinler **taslaktır**; programda gösterilmez. Avukat onaylayıp
> düzeltince çeviri dosyasına (packages/i18n/messages) alınır, `KVKK_VERSION` yeni tarihe çekilir ve aşağıdaki
> "Programda yapılacaklar" bölümü uygulanır. Köşeli parantezli yerler `[...]` avukatın / Cenk'in dolduracağı bilgilerdir.

## 0. Avukata sorular (önce bunlar netleşmeli)

1. **Saklama süreleri.** Programda süre alanları hazır (Ayarlar > Güvenlik; şimdilik "süresiz"). Önerimiz: oturum
   kayıtları (cihaz, internet adresi) 12 ay; SMS/e-posta metinleri 24 ay; işlem geçmişi 10 yıl; erişim kaydı 30 gün
   (uygulanıyor); yedekler 14 gün (+ istenirse aylık yedek 12 ay); pasif müşteri hesabı `[...]` yıl. Uygun mu?
2. **Yurt dışı aktarım.** Aşağıdaki hizmetler yurt dışında. KVKK md. 9 (2024 değişikliği) kapsamında hangi yol
   izlenmeli: standart sözleşme + Kurul'a bildirim mi, açık rıza mı? Hangileri için?
3. **Açık rıza gereken işleme var mı?** Bugünkü kayıt ekranında tek kutu var: "okudum, işlenmesini kabul ediyorum".
   Aydınlatma ile rıza ayrı olmalı. Önerimiz: kutu yalnız "Aydınlatma metnini okudum" olsun; ayrı rıza kutusu yalnız
   gerçekten rıza gereken işleme için (ör. ticari ileti, yurt dışı aktarım rızaya dayanacaksa) eklensin.
4. **Personel konumu.** Konum yalnız iş anında (günü başlat, varış, QR okutma) alınıyor; sürekli izleme yok. Hukuki
   sebep "meşru menfaat / iş sözleşmesinin ifası" yeterli mi, ayrıca yazılı bilgilendirme/imza gerekir mi?
5. **VERBİS** kaydı gerekiyor mu (çalışan sayısı / yıllık bilanço eşiği)?
6. **Başvuru kanalı.** İlgili kişi başvuruları için adres: `[posta adresi]`, `[KEP adresi]`, `[e-posta]`.

## 1. Hangi veri, kimde, nerede (envanter — metinlerin dayanağı)

| Kimin verisi | Veri | Amaç |
|---|---|---|
| Müşteri (bina yöneticisi, sakin, cari yetkilisi) | Ad, soyad, cep telefonu, e-posta (isteğe bağlı), bağlı olduğu bina, arıza bildirimleri, imza (form onayı), giriş kayıtları (zaman, cihaz, internet adresi) | Portal girişi, bakım/arıza bilgilendirme, form onayı, tahsilat |
| Cari (firma/site) | Unvan, vergi no, adres, borç/alacak, ödeme kayıtları | Sözleşme, faturalama, yasal defter yükümlülüğü |
| Personel | Ad, soyad, telefon, e-posta, fotoğraf, rol, mesai (günü başlat/bitir), iş anındaki konum, özlük belgeleri, yaptığı işlemler | İş organizasyonu, iş güvenliği, işin ispatı |

| Hizmet sağlayıcı | Ne gider | Nerede |
|---|---|---|
| Sunucu barındırma `[sağlayıcı adı]` | Tüm veriler (şifreli yedek dahil) | `[ülke]` |
| Verimor (SMS) | Telefon numarası, mesaj metni | Türkiye |
| Brevo (e-posta) | E-posta adresi, mesaj metni, ekler | AB (Fransa) |
| Expo / Apple / Google (telefon bildirimi) | Cihaz bildirim kimliği, bildirim metni | ABD |
| Google Haritalar | Bina adresi/konumu (kişi adı gitmez) | ABD |
| iyzico (online ödeme; açılırsa) | Ad, soyad, telefon, e-posta, tutar (kart bilgisi programa hiç girmez) | Türkiye |
| İkinci yedek kopyası `[varsa sağlayıcı]` | Şifreli yedek dosyası | `[ülke]` |

## 2. TASLAK — Müşteri aydınlatma metni (portal kaydı ve portal içinde)

**Veri sorumlusu:** `[Şirket tam unvanı]`, `[adres]`, `[MERSİS no]` ("Şirket").

**İşlenen veriler:** adınız, soyadınız, cep telefonunuz, (verdiyseniz) e-posta adresiniz, bağlı olduğunuz bina/daire,
arıza bildirimleriniz ve yazdığınız notlar, bakım/arıza formlarındaki imzanız ve portala giriş kayıtlarınız (zaman,
cihaz türü, internet adresi).

**Amaçlar ve hukuki sebepler (KVKK md. 5/2):** asansör bakım/onarım sözleşmesinin kurulması ve ifası (c); bakım,
periyodik kontrol ve belgelendirmeye ilişkin yasal yükümlülüklerimiz (ç); arıza bildirimlerinizi almak, sizi
bilgilendirmek, hizmetin ispatı ve sistem güvenliği için meşru menfaatimiz (f).

**Kimlere aktarılır:** yalnız hizmetin verilmesi için çalıştığımız hizmet sağlayıcılara ve yalnız gerektiği kadar:
SMS için Verimor (Türkiye); e-posta için Brevo (Avrupa Birliği); telefon uygulaması bildirimleri için Apple, Google ve
Expo (ABD); online ödeme yaparsanız iyzico (Türkiye); sunucu barındırma için `[sağlayıcı, ülke]`. Yurt dışındaki
sağlayıcılara aktarım `[avukat: md. 9'daki dayanak]` kapsamında yapılır. Yasal zorunluluk hâlinde yetkili kurumlara
bildirilir. Verileriniz reklam amacıyla kimseyle paylaşılmaz.

**Saklama süresi:** hesabınız açık kaldığı sürece; hesabınızı sildiğinizde ya da kaydınız kapatıldığında kimlik ve
iletişim bilgileriniz `[süre]` içinde anonimleştirilir. Mali kayıtlar yasal süresince (10 yıl), giriş kayıtları
`[12 ay]`, mesaj metinleri `[24 ay]`, yedekler `[14 gün]` saklanır.

**Haklarınız (KVKK md. 11):** verilerinizin işlenip işlenmediğini öğrenme, bilgi isteme, düzeltilmesini, silinmesini
veya yok edilmesini isteme, aktarıldığı kişileri öğrenme, itiraz etme ve zararınızın giderilmesini isteme. Başvuru:
`[posta adresi]`, `[KEP]`, `[e-posta]`. Hesabınızı portaldaki "Hesabımı sil" bölümünden kendiniz de silebilirsiniz.

## 3. TASLAK — Personel aydınlatma metni (ilk girişte gösterilecek)

**İşlenen veriler:** kimlik ve iletişim bilgileriniz, fotoğrafınız, göreviniz ve yetkileriniz, mesai kayıtlarınız
(günü başlat/bitir saatleri), **yalnız iş anında** alınan konumunuz (günü başlatma, sahaya varış, QR okutma, form
tamamlama anları; sürekli konum takibi yapılmaz), programda yaptığınız işlemlerin kaydı (kim, ne zaman, ne yaptı),
giriş kayıtlarınız (zaman, cihaz, internet adresi), özlük belgeleriniz ve telefon uygulamasında çektiğiniz fotoğraflar.

**Amaçlar ve hukuki sebepler:** iş sözleşmesinin ifası (md. 5/2-c); iş sağlığı ve güvenliği, asansör mevzuatı ve
çalışma mevzuatından doğan yükümlülükler (md. 5/2-ç); işin planlanması, müşteriye karşı hizmetin ispatı ve sistem
güvenliği için işverenin meşru menfaati (md. 5/2-f).

**Kimler görür:** yetkisi olan yöneticiler ve ofis çalışanları. Müşteriye giden formlarda ve bildirimlerde adınız
(ve isterseniz fotoğrafınız) görünür. Hizmet sağlayıcılar: müşteri metnindekilerle aynı.

**Saklama süresi:** iş ilişkisi süresince ve bittikten sonra `[yasal süre: özlük dosyası 10 yıl / avukat]`;
konum ve mesai kayıtları `[süre]`.

**Haklarınız ve başvuru:** müşteri metnindekiyle aynı.

Onay kutusu önerisi: "Personel aydınlatma metnini okudum." (rıza değil, bilgilendirme kaydı; tarih ve metin sürümü
saklanır).

## 4. TASLAK — Gizlilik politikası (herkese açık sayfa; mağazalar için de şart)

Kısa, sade bir sayfa: (1) kimiz ve nasıl ulaşılır; (2) hangi verileri topluyoruz (bölüm 1 tablosu, sade dille);
(3) telefon uygulamasının istediği izinler ve nedeni: **kamera** (bakım/arıza fotoğrafı, QR okutma), **konum**
(yalnız iş anında, yalnız personel), **bildirim** (arıza ve iş bildirimleri); (4) kimlerle paylaşıyoruz (hizmet
sağlayıcı listesi, ülkeleriyle); (5) ne kadar saklıyoruz; (6) güvenlik (şifreli bağlantı, şifreli yedek, yetki
denetimi); (7) haklarınız ve hesap silme (panel.artlift.com.tr/hesap-silme); (8) çocuklar: hizmet 18 yaş altına
yönelik değildir; (9) değişiklikler ve yürürlük tarihi. Adres önerisi: `panel.artlift.com.tr/gizlilik`.

## 5. Programda yapılacaklar (avukat onayından SONRA; şimdi yapılmadı)

- Müşteri metni çeviri dosyasında güncellenir (tr + en), `KVKK_VERSION` yeni tarih olur.
- Kayıt ekranında kutu "okudum" olarak sadeleşir; rıza gereken işleme varsa ayrı, isteğe bağlı kutu eklenir.
- Personel metni ilk girişte gösterilir; "okudum" kaydı (tarih + sürüm) kullanıcı kartına yazılır.
- Herkese açık `/gizlilik` sayfası açılır; giriş, kayıt ve mağaza sayfalarından bağlantı verilir.
- Saklama süreleri Ayarlar > Güvenlik'e girilir (guvenlik-07 ile hazır).
