# ADR-0008: Arka plan işleri API sürecinde, kuyruk veritabanında

- Tarih: 24.12.2026 (karar Aşama 11'de, 16.12.2026'da alındı; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul
- İlgili: mimari dokümanın ilk sürümündeki "Redis + BullMQ, ayrı işçi" planı (bu kayıt onun yerine geçer)

## Bağlam
İlk planda SMS/e-posta/PDF işleri Redis + BullMQ kuyruğunda, ayrı bir işçi sürecinde çalışacaktı. Gerçek yük küçük
(günde yüzlerce mesaj, saatlik taramalar) ve en önemli gereksinim "kayıt yazıldıysa mesajı da mutlaka sıraya girsin"di;
bu, kuyruğun veritabanı işlemiyle aynı işlemde yazılmasını gerektirir.

## Karar
- **Giden kutusu (outbox):** mesaj, olayı yazan işlemle aynı işlemde `message` tablosuna `QUEUED` yazılır. `MessageWorker`
  API sürecinde düzenli aralıkla sıradakileri `FOR UPDATE SKIP LOCKED` ile alır, gönderir, başarısızı artan beklemeyle yeniden dener;
  10 dakikadan uzun "gönderiliyor"da kalan satır sıraya geri döner.
- **Zamanlanmış taramalar** (hatırlatmalar, sözleşme uzatma, borç yazma, yedek sonucu vb.) servislerin `onModuleInit`'inde
  `setInterval` ile kurulur; testte kapalıdır, her tarama tekrar çalışmaya dayanıklıdır (idempotent).
- **Uzun işler** (Excel raporu) `report_export` tablosunda sıraya girer, aynı süreçte işlenir; yarıda kalan iş bir kez yeniden denenir (mimari-05).
- Bütün işler `common/job-heartbeat.ts` ile izlenir; hata/gecikme yetkiliye zil olarak gider (mimari-03).

## Sonuçlar
- (+) Redis yok, ayrı süreç yok; mesaj kaybı yok (işlemle birlikte yazılır); kuyruk SQL ile incelenebilir.
- (−) **API tek kopya çalışmalıdır**: iki kopya taramaları iki kez çalıştırır (giden kutusu satır kilidiyle güvenlidir, taramaların çoğu idempotenttir ama bildirim tekrarı olabilir).
- (−) Ağır rapor hesapları API ile aynı süreci paylaşır; `ReportGate` aynı anda en çok 2 ağır rapora izin verir (mimari-09).
- Geçiş yolu: aynı kod `WORKER=1` gibi bir bayrakla ikinci süreçte yalnız zamanlayıcıları çalıştıracak biçimde ayrılır; Redis ancak ölçek gerektirirse eklenir.
