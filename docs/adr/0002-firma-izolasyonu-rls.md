# ADR-0002: Firma izolasyonu — PostgreSQL satır düzeyi güvenlik (RLS)

- Tarih: 06.12.2026 · Durum: Kabul

## Bağlam
Yazılım ileride birden fazla firmaya satılabilir. Bir firmanın verisinin başka firmaya görünmesi
en ağır hatadır ve yalnızca uygulama koduna ("her sorguya firma filtresi eklemeyi unutmamak") bırakılmamalı.

## Karar
- Her tabloda `tenant_id`. Her tabloda RLS açık ve **zorlanmış** (`FORCE ROW LEVEL SECURITY`).
- Politika: `tenant_id = app_current_tenant()`; değer her işlemde `set_config('app.tenant_id', ..., true)` ile verilir.
- Uygulama, tablo sahibi olmayan **`artlift_app`** rolüyle bağlanır; migration'lar ayrı **`artlift`** rolüyle çalışır.
- Kod tarafında tüm sorgular `PrismaService.tx(tenantId, fn)` içinden geçer; firma bağlamı kurulmamış bağlantı hiçbir satır görmez.
- Firma, istekte `X-Tenant` başlığı (mobil/test), alan adı eşleşmesi veya varsayılan firma ile belirlenir.
  Erişim token'ındaki firma ile isteğin firması uyuşmazsa istek reddedilir.

## Sonuçlar
- Kodda filtre unutulsa bile veritabanı başka firmanın satırını döndürmez/yazdırmaz (testle kanıtlı:
  `apps/api/test/tenant-isolation.test.ts`).
- Her istek kısa bir veritabanı işlemi içinde çalışır; bu ölçekte performans etkisi önemsizdir.
- Firmalar arası raporlama gerekirse (ör. platform yöneticisi) ayrı, açıkça yetkilendirilmiş bir rol gerekecek.
