# ADR-0004: Yetki modeli

- Tarih: 06.12.2026 · Durum: Kabul

## Bağlam
Firma tarafı (yetkili, ofis, teknisyen) ve müşteri tarafı (bina yöneticisi, görevli, sakin) rolleri var.
Proje sahibi rolleri ve yetkileri panelden değiştirebilmek, kişiye özel istisna tanımlayabilmek istiyor.

## Karar
- **İzin anahtarları kodda sabittir** (İngilizce, `modül.eylem`: `user.read`, `role.manage`...), `packages/shared/src/permissions.ts`.
  Ekrandaki adları çeviri dosyasından gelir. Her yeni modül kendi anahtarlarını ekler.
- **Rol** = izin anahtarlarının panelden düzenlenen kümesi + web/mobil erişim bayrakları. Bir kişide birden fazla rol olabilir.
- **Kişisel istisna**: rolün verdiğine ek izin (GRANT) veya rolden geleni kaldırma (REVOKE).
- **Kapsam**: rol ataması `TENANT` (tüm firma), `ASSIGNED`, `CUSTOMER`, `BUILDING` kapsamlarından biriyle yapılır.
  Müşteri tarafı kapsamlar binalar eklendiğinde (Aşama 1) devreye girer; şu an atanamaz.
- **Yetkili (owner)** sistem rolü her zaman tüm izinlere sahiptir, değiştirilemez; son yetkili rolünden çıkarılamaz.
- Kontrol her uç noktada sunucuda yapılır (`@RequirePermission`); arayüzdeki gizleme yalnızca kolaylıktır.
  Başka firmanın veya kapsam dışı kaydı istenirse **404** döner (varlığı sızmaz).

## Sonuçlar
- Mimari dokümanın ilk sürümündeki Türkçe anahtar örnekleri (`musteri.goruntule`) İngilizce anahtarlarla değiştirildi.
- İzin değişikliği o roldeki herkese anında yansır (her istekte yeniden hesaplanır).
