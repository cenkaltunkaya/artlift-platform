# Yapılacaklar Listesi

Proje sahibinin ve Claude'un bekleyen işleri. **Tek doğruluk kaynağı budur**: her iş verildiğinde buraya eklenir, bitince işaretlenir.
Proje sahibi "bana düşen işler", "sıradaki işler", "yapacaklarım" gibi bir şey sorduğunda bu liste madde madde verilir.
İşaretler: 📱 telefondan yapılabilir · 💻 bilgisayar gerekir.

## Sahibin yapacakları

### Şimdi
- [ ] 📱 **Personel > Ata Test Altunkaya: şifreyi sıfırla, rolüne Yetkili (yönetici) ekle ve geçici şifreyi Claude'a yaz.** (Hesap şu an teknisyen rolünde; teklif/sözleşme ve ayar ekranlarını görmüyor.) Canlı uçtan uca testler (Aşama 6, 7) ve tasarım biriminin canlı kontrolleri bunu bekliyor.
- [ ] 📱 Firma ayarları > Logo: logoyu bir kez yeniden yükle (beyaz kenarlar artık otomatik kırpılıyor)
- [ ] 💻/📱 **Sunucuda henüz hiç asansör yok**: arıza/bakım açabilmek için önce Liftdesk listesini Veri aktarımı ekranından aktar (bilgisayar) ya da denemek için Asansörler > Asansör ekle ile birkaç tane elle ekle (telefon)
- [ ] 📱 Giriş ekranında "Şifremi unuttum" ile SMS'i dene; kod **Artlift** başlığıyla geldi mi, Claude'a yaz (giriş yaptıktan sonra Firma ayarları > SMS denemesi düğmesi de var)
- [ ] 📱 İlk girişi yap (GitHub'a girilen telefon + geçici şifre), kalıcı şifreni belirle
- [ ] 📱 Google Cloud'da harita anahtarının izinli adreslerine `panel.artlift.com.tr/*` ekle (telefondan Google Cloud Console uygulaması veya tarayıcı)
- [ ] 📱 Bir bina kartında haritayı dene (açılıyor mu)
- [ ] 📱 Firma ayarları > Arıza ayarları: "Mahsur kalmada SMS alacak yetkililer"i seç
- [ ] 📱 Liftdesk teknisyenlerini (Nihat Kürşat, Onur Durdu) personel olarak ekle
- [ ] 📱 Firma ayarları > Mesai saatleri: 2027 dini bayram tarihlerini ekle (her yıl tekrar)
- [ ] 💻 Liftdesk müşteri ve asansör dosyalarını Veri aktarımı ekranından sunucuya aktar; sonra "Liftdesk personelini eşleştirin" kartından teknisyenleri eşleştir
- [ ] 📱 GitHub'da `claude/teshis-sms` dalını sil (isteğe bağlı, zararsız)

### Aşama 6 (stok) için — modül canlıda (15.12.2026), kararlar varsayım
- [ ] 📱 Panelde Stok menüsüne göz at; "Aşama 6 kararları"ndaki varsayımlardan değişmesini istediğin var mı söyle
- [ ] 📱/💻 Liftdesk stok ekranlarının görüntüleri: ürün listesi, ürün kartı, giriş/çıkış hareketleri, depo/araç stoku
- [ ] 💻 Stok Excel dosyası (Stok > Malzemeler > Excel'den yükle ekranındaki şablona uyarlanır)
- [ ] 📱 Teknisyenlere araç deposu aç (Stok > Depolar > Yeni depo > Araç deposu)

### Aşama 8 (revizyon + montaj iş emri) için
- [x] 📱 8 soruyu cevapla (16.12.2026, hepsi onaylandı)
- [ ] 📱/💻 Liftdesk revizyon/montaj ekranları ve örnek bir teslim tutanağı (varsa)

### Aşama 7 (teklif + sözleşme) için — kararlar onaylandı (16.12.2026)
- [ ] 💻 Liftdesk aktarımı yapıldıktan sonra Sözleşmeler > "Liftdesk'ten sözleşme oluştur" düğmesine bas; "ücreti eksik" listesini kontrol et
- [ ] 📱 Firma ayarları > Teklif ayarları: teklif tiplerine göre şartlar metnini yaz (PDF'in altına basılır)
- [ ] 📱/💻 Liftdesk teklif ekranlarının görüntüleri: teklif listesi, teklif hazırlama, teklif PDF'i, sözleşme kartı
- [ ] 💻 Örnek bir bakım, revizyon ve yedek parça teklifi PDF'i (Liftdesk'ten veya Word'den)

### Daha sonra
- [ ] Programı satmadan önce: yedek bir insan geliştirici/sistem yöneticisiyle (serbest çalışan da olur) acil durum anlaşması; müşterilerle hizmet sözleşmesi ve KVKK veri işleyen sözleşmesi
- [ ] KVKK aydınlatma metnini avukata kontrol ettir (müşterilere açmadan önce)
- [ ] BAYT API/web servis dokümanı (Aşama 10'dan önce)
- [ ] Meta (WhatsApp Business) işletme doğrulaması (Aşama 11'den önce)

### Biten
- [x] Turhost sunucu alındı (92.119.79.183)
- [x] Verimor: API kullanıcısı, izinli IP, onaylı başlık (Artlift)
- [x] Turhost DNS: `panel` A kaydı
- [x] GitHub gizli ayarları (5 adet)

## Claude'un yapacakları
- [x] Ayarlara "Deneme SMS'i gönder" düğmesi (Verimor hatasını ekranda gösterir)
- [x] Yayın iş akışında sunucu SSH anahtarı sabitlendi
- [x] Aşama 6: malzeme ve stok (PR #14, 15.12.2026; ekran görüntüleri ve Excel gelince uyarlanacak)
- [ ] Aşama 6 ve 7 canlı uçtan uca testi (test hesabı şifresi bekleniyor)
- [ ] Satış öncesi destek hazırlığı (Aşama 15'e kadar): kalıcı "sunucu teşhis" ve "önceki sürüme geri dön" iş akışları, dışarıdan erişim izleme (site çökünce sahibin telefonuna bildirim), yedeklerin sunucu dışı kopyası ve geri yükleme denemesi, arıza durumunda ne yapılacağını anlatan kısa el kitabı
- [ ] Aşama 15: anahtarlı SSH girişi (şifreli girişi kapat), yedeklerin sunucu dışı kopyası, erişim izleme, test verisinin temizlenmesi
