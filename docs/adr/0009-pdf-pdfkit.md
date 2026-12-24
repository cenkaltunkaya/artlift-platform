# ADR-0009: PDF'ler pdfkit ile sunucuda çizilir

- Tarih: 24.12.2026 (karar Aşama 3'te alındı; kayıt denetim mimari-20 ile yazıldı) · Durum: Kabul
- İlgili: mimari dokümanın ilk sürümündeki "HTML şablon → Chromium" planı (bu kayıt onun yerine geçer)

## Bağlam
İlk planda PDF'ler HTML şablonundan Chromium ile üretilecekti. Chromium Docker imajını yüzlerce MB büyütür, her PDF için
yüksek bellek ister ve küçük sunucuda (tek süreç) diğer istekleri etkiler.

## Karar
- PDF'ler `pdfkit` ile doğrudan çizilir (`*.pdf.ts` dosyaları; ortak kâğıt/başlık yardımcıları `common/pdf-paper.ts`).
- Yazı tipi DejaVu (Türkçe karakterler tam); firma logosu ve bilgileri firma ayarından gelir.
- Müşteriye giden PDF'ler ayrı DTO'dan beslenir: iç maliyet/kâr alanları PDF'e giremez.
- A4/A5 kâğıt ölçüleri testle korunur (`pdfPageSizes`).

## Sonuçlar
- (+) Küçük imaj, düşük bellek, hızlı üretim; tarayıcı bağımlılığı yok.
- (−) Düzen kodla çizilir; tasarım değişikliği HTML/CSS kadar kolay değildir. Serbest tasarımlı, müşteriye özel şablon ihtiyacı doğarsa HTML → PDF yolu yeniden değerlendirilir.
