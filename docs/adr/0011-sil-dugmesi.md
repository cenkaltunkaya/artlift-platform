# ADR-0011: "Sil" gizler; para ve stok ters kayıtla geri alınır

- Tarih: 24.12.2026 (karar 20.12.2026; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul
- Ayrıntı: `docs/01-gereksinimler.md` "Sil düğmesi", "Bağlı kayıtlar ve zincirle iptal"

## Karar
- Hiçbir iş kaydı veritabanından silinmez. "Sil" düğmesi kaydı `deleted_at` / `deleted_by_id` ile gizler; Yönetim > Silinenler'den geri getirilir. Arşivleme (`archived_at`) ayrıdır: kayıt pasiftir ama görünür.
- Tek istisna: hiç gönderilmemiş/işlenmemiş **taslak teklif** gerçekten silinir.
- Para ve stok hareketleri değiştirilemez (tetikleyiciyle korunur); düzeltme **ters kayıt** ile yapılır (tahsilat iptali, stok ters hareketi). İşlem geçmişi (`audit_log`) değiştirilemez.
- Bağlı kayıtlar (teklif → iş emri → stok → borç) "zincirle iptal" akışıyla, önizlemeli olarak sırayla geri alınır.
- Kişisel veri silme talebi (KVKK) silme değil **anonimleştirme**dir; saklama süresi temizliği firma ayarına bağlıdır ve varsayılan kapalıdır.

## Sonuçlar
- (+) Yanlışlıkla silme geri alınabilir; muhasebe izi bozulmaz; denetimde "kim, ne zaman" her zaman yanıtlanır.
- (−) Her liste sorgusu `deleted_at IS NULL` süzer (kısmi dizinlerle desteklenir); tablolar yalnız büyür.
