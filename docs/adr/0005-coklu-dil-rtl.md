# ADR-0005: Çoklu dil ve sağdan sola yazım

- Tarih: 06.12.2026 · Durum: **Kısmen yerine geçti (16.12.2026)** — Arapça ve sağdan sola düzen kaldırıldı.

> **16.12.2026 güncellemesi (proje sahibinin kararı):** diller yalnız Türkçe ve İngilizce'dir; `ar.json` silindi, `<html dir="rtl">` ve RTL testleri kaldırıldı, daha önce `ar` seçmiş kullanıcılar `tr`'ye döner. Aşağıdaki kararların **geri kalanı geçerlidir**: metinler çeviri dosyasından gelir, API hata anahtarı döner, `pnpm i18n:check` CI'da zorunludur ve CSS yön bağımsız (`ms-/me-/ps-/pe-`) yazılmaya devam eder (Arapça ileride yeniden açılırsa düzen hazır olsun diye). Aşağıdaki metin 06.12.2026 hâliyle tarihsel kayıt olarak durur.

## Karar
- Diller: Türkçe (varsayılan), İngilizce, Arapça. Metinler `packages/i18n/messages/{tr,en,ar}.json`.
- Kullanıcıya görünen hiçbir metin koda gömülmez. API hataları metin değil **çeviri anahtarı** döner
  (`{ code, messageKey: "errors.phone_taken", fields }`); istemci kullanıcının dilinde gösterir.
- `pnpm i18n:check` her dilde aynı anahtarların ve aynı `{değişken}`lerin bulunduğunu, koddaki her hata
  kodunun çevirisi olduğunu denetler; CI'da eksik çeviri hatadır.
- Arapça seçildiğinde `<html dir="rtl">`. CSS'te yalnızca yön bağımsız sınıflar (`ms-/me-/ps-/pe-/start-/end-`);
  yön bildiren ikonlar (ok, geri) RTL'de çevrilir. Telefon numaraları ve kodlar her dilde soldan sağa gösterilir.
- Tarih/saat her zaman **Europe/Istanbul** saatiyle, dile uygun biçimde gösterilir; veritabanında `timestamptz`.
- Dil tercihi kullanıcı profilinde saklanır (SMS/bildirim dili için) ve tarayıcıda çerezle hatırlanır.
