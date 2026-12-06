# ADR-0003: Kimlik doğrulama

- Tarih: 06.12.2026 · Durum: Kabul

## Bağlam
Proje sahibinin kararı: giriş yalnızca **telefon + şifre**; iki adımlı doğrulama isteğe bağlı.
Aynı API web tarayıcısına ve mobil uygulamaya hizmet edecek.

## Karar
- Şifreler **argon2id** ile saklanır. Kural: en az 8 karakter, harf ve rakam.
- **Erişim token'ı** (JWT, 15 dk) + **yenileme token'ı** (rastgele, 30 gün, veritabanında yalnızca özeti).
  Yenileme her kullanımda değişir (rotasyon). Eski token tekrar kullanılırsa çalınmış sayılır ve oturum kapanır;
  ağ kopmalarına karşı bir önceki token 30 sn içinde bir kez daha kabul edilir.
- Web: token'lar `httpOnly` çerezlerde; JavaScript erişemez. Değiştirici isteklerde `X-Requested-With: artlift`
  başlığı zorunlu (CSRF koruması). Mobil: token'lar yanıt gövdesinde, `Authorization: Bearer` ile gönderilir.
- Her istekte oturum ve kullanıcı durumu veritabanından kontrol edilir: pasife alınan kişinin oturumu **anında** düşer.
- 5 hatalı denemede hesap 15 dk kilitlenir. Hatalı girişte kayıtlı/kayıtsız numara için **aynı** cevap döner.
- Şifre sıfırlama SMS koduyla (6 hane, 5 dk, en fazla 5 deneme, tek kullanımlık). SMS sağlayıcı soyut; geliştirmede konsola yazar.
- İki adımlı doğrulama: TOTP (Google Authenticator vb.); gizli anahtar AES-256-GCM ile şifreli saklanır.
  Firma, belirli roller için zorunlu tutabilir; o rollerdeki kişi kurulumu yapmadan işlem yapamaz.
- Yetkilinin eklediği kişiye geçici şifre verilir; ilk girişte değiştirmek zorunludur.

## Sonuçlar
- Gerçek SMS sağlayıcısı seçilmeden canlıya geçilemez (şifremi unuttum SMS'e bağlı). Bekleyen iş olarak takipte.
- E-posta ile giriş/sıfırlama yok; ileride istenirse aynı yapıya eklenebilir.
