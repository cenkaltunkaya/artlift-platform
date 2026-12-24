#!/bin/bash
# Yedeğin açılabildiğini ve okunabildiğini dener (Aşama 15). Başarıda üst bilgiye "dogrulandi": true yazar.
#
#   yedek-dogrula.sh <arşiv yolu | yedek adı | son> [--tam [--hedef-db ad]] [--dry-run]
#
# Hızlı doğrulama (her yedekten sonra): sha256 → şifre çözme + tar bütünlüğü (tüm arşiv) → manifest okunur →
#   pg_restore --list (veritabanı dökümü okunabiliyor mu) → zorunlu parçalar var mı.
# --tam (ayda bir zamanlayıcıyla): ayrıca geçici bir veritabanına gerçekten geri yükler, tablo satır sayılarını
#   manifestle karşılaştırır ve geçici veritabanını siler. Canlı veritabanına ve dosyalara dokunmaz.
set -Eeuo pipefail
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/yedek/ortak.sh
. "$BURASI/ortak.sh"

HEDEF=""
TAM=""
HEDEF_DB="artlift_deneme"
while [ $# -gt 0 ]; do
  case "$1" in
    --tam) TAM=1; shift ;;
    --hedef-db) HEDEF_DB="${2:-}"; shift 2 ;;
    --dry-run) KURU=1; shift ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) hata "Bilinmeyen seçenek: $1" ;;
    *) HEDEF="$1"; shift ;;
  esac
done
[ -n "$HEDEF" ] || hata "Yedek belirtilmedi"
[[ "$HEDEF_DB" =~ ^[a-z_][a-z0-9_]{0,40}$ ]] || hata "Geçersiz veritabanı adı"
[ "$HEDEF_DB" != "$PG_VERITABANI" ] || hata "Hedef canlı veritabanı olamaz"

if [ "$HEDEF" = son ]; then
  HEDEF="$(yedek_adlari gece | tail -n 1)"
  [ -n "$HEDEF" ] || hata "Gece yedeği yok"
fi
case "$HEDEF" in
  */*) ARSIV="$HEDEF" ;;
  *) ARSIV="$YEDEK_DIZINI/${HEDEF%.tar.gpg}.tar.gpg" ;;
esac
AD="$(basename "$ARSIV" .tar.gpg)"
META="$YEDEK_DIZINI/$AD.json"
[[ "$AD" =~ $ADIM_RE ]] || hata "Geçersiz yedek adı: $AD"
[ -f "$ARSIV" ] || hata "Arşiv yok: $ARSIV"
[ -f "$META" ] || hata "Üst bilgi yok: $META"

if [ -n "$KURU" ]; then
  log "[kuru] $AD: sha256, şifre çözme + tar, manifest, pg_restore --list${TAM:+, $HEDEF_DB veritabanına geri yükleme ve satır sayısı karşılaştırması}"
  exit 0
fi

GECICI="$(mktemp -d)"
# guvenlik-11 (24.12.2026 denetimi): aylık tam denemenin sonucu durum dosyasına yazılır (başarılı da, başarısız da);
# panel "Yedekler" sayfasında gösterir, başarısızsa API sahibe bildirim + SMS gönderir.
DENEME_BITTI=""
DOSYA_ORNEK=0
deneme_yaz() { # $1 = true|false
  [ -n "$TAM" ] && [ -z "$KURU" ] || return 0
  mkdir -p "$DURUM_DIZINI" || return 0
  jq -n --arg z "$(simdi)" --arg ad "$AD" --argjson ok "$1" --argjson n "$DOSYA_ORNEK" \
    '{zaman: $z, basarili: $ok, ad: $ad, dosyaOrnek: $n}' | json_yaz "$DURUM_DIZINI/son-deneme.json" || true
}
temizle() {
  [ -n "$DENEME_BITTI" ] || deneme_yaz false
  rm -rf "$GECICI"
  if [ -n "$TAM" ] && veritabani_var_mi "$HEDEF_DB" 2>/dev/null; then
    sql postgres "DROP DATABASE IF EXISTS $HEDEF_DB" >/dev/null || true
  fi
}
trap temizle EXIT

log "Doğrulama: $AD"
(cd "$YEDEK_DIZINI" && sha256sum --status -c "$AD.tar.gpg.sha256") || hata "sha256 tutmuyor (dosya bozulmuş veya değiştirilmiş)"

# Tüm arşiv bir kez baştan sona açılır: gpg bütünlük denetimi (MDC) ve tar yapısı birlikte denenir.
coz "$ARSIV" | tar -tf - > "$GECICI/liste" || hata "Arşiv açılamadı (parola yanlış veya arşiv bozuk)"
for parca in manifest.json veritabani.dump dosyalar ayarlar; do
  grep -qx -e "$parca" -e "$parca/" "$GECICI/liste" || hata "Arşivde eksik parça: $parca"
done

coz "$ARSIV" | tar -xOf - manifest.json > "$GECICI/manifest.json"
jq -e '.ad and .tablolar' "$GECICI/manifest.json" >/dev/null || hata "Manifest okunamadı"
[ "$(jq -r .ad "$GECICI/manifest.json")" = "$AD" ] || hata "Manifest başka bir yedeğe ait"

# mimari-02: dosyaları "fark" olan yedek, tabanı olmadan geri yüklenemez: taban yerinde, sağlam ve doğrulanmış olmalı.
if [ "$(jq -r '.dosyaTuru // "tam"' "$GECICI/manifest.json")" = fark ]; then
  taban="$(jq -r '.dosyaTabani // empty' "$GECICI/manifest.json")"
  [[ "$taban" =~ $ADIM_RE ]] || hata "Fark yedeğinde taban adı yok"
  grep -qx dosya-listesi "$GECICI/liste" || hata "Fark yedeğinde dosya listesi yok"
  [ -f "$YEDEK_DIZINI/$taban.tar.gpg" ] || hata "Dosya tabanı yok: $taban"
  (cd "$YEDEK_DIZINI" && sha256sum --status -c "$taban.tar.gpg.sha256") || hata "Dosya tabanının sha256'sı tutmuyor: $taban"
  [ "$(meta_alan "$taban" dogrulandi)" = true ] || hata "Dosya tabanı doğrulanmamış: $taban"
  [ "$(meta_alan "$taban" dosyaTuru)" = tam ] || hata "Dosya tabanı tam değil: $taban"
fi

# pg_restore --list yalnız içindekiler tablosunu okur; kalan akış boşa okunur (yoksa gpg "broken pipe" verir).
coz "$ARSIV" | tar -xOf - veritabani.dump | { pg pg_restore --list > "$GECICI/toc" && cat > /dev/null; } ||
  hata "Veritabanı dökümü okunamadı (pg_restore --list)"
tablo_verisi=$(grep -c ' TABLE DATA ' "$GECICI/toc" || true)
[ "$tablo_verisi" -gt 0 ] || hata "Dökümde tablo verisi yok"
log "Hızlı doğrulama tamam: $tablo_verisi tablo verisi, $(grep -c '^dosyalar/.*[^/]$' "$GECICI/liste" || true) dosya"

tam_sonuc=""
if [ -n "$TAM" ]; then
  log "Tam deneme: $HEDEF_DB veritabanına geri yükleme"
  sql postgres "DROP DATABASE IF EXISTS $HEDEF_DB" >/dev/null
  sql postgres "CREATE DATABASE $HEDEF_DB OWNER $PG_KULLANICI" >/dev/null
  coz "$ARSIV" | tar -xOf - veritabani.dump | { pg pg_restore -d "$HEDEF_DB" --exit-on-error --single-transaction && cat > /dev/null; } ||
    hata "Geri yükleme denemesi başarısız"
  satir_sayilari "$HEDEF_DB" | awk '{ printf "%s\t%s\n", $1, $2 }' |
    jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {(.[0]): (.[1] | tonumber)}) | add // {}' > "$GECICI/sayim.json"
  kesin=$(jq -r '.sayimKesin' "$GECICI/manifest.json")
  fark=$(jq -n --slurpfile m "$GECICI/manifest.json" --slurpfile g "$GECICI/sayim.json" \
    '[($m[0].tablolar | keys) + ($g[0] | keys) | unique[] as $t | select($m[0].tablolar[$t] != $g[0][$t]) | "\($t): yedek=\($m[0].tablolar[$t]) geri=\($g[0][$t])"]')
  if [ "$(jq length <<<"$fark")" -gt 0 ]; then
    if [ "$kesin" = true ]; then
      jq -r '.[]' <<<"$fark" >&2
      hata "Satır sayıları tutmuyor"
    fi
    # Döküm sırasında yazan olduysa sayım kesin değildir: tablo listesi aynıysa kabul, farklar yazılır.
    log "Uyarı (sayım kesin değil, yedek sırasında yazan vardı): $(jq -r 'join("; ")' <<<"$fark")"
    [ "$(jq -n --slurpfile m "$GECICI/manifest.json" --slurpfile g "$GECICI/sayim.json" '($m[0].tablolar | keys) == ($g[0] | keys)')" = true ] ||
      hata "Tablo listesi tutmuyor"
  fi
  log "Tam deneme tamam: $(jq length "$GECICI/sayim.json") tablo, $(jq '[.[]] | add // 0' "$GECICI/sayim.json") satır"
  # Dosyalardan örnek: arşivdeki fotoğraf/imza dosyalarından en çok 25'i gerçekten açılır (boş ya da okunamayan dosya hata).
  grep '^dosyalar/.*[^/]$' "$GECICI/liste" | shuf -n 25 > "$GECICI/ornekler" || true
  if [ -s "$GECICI/ornekler" ]; then
    mkdir -p "$GECICI/ornek"
    coz "$ARSIV" | { tar -xf - -C "$GECICI/ornek" --no-same-owner -T "$GECICI/ornekler" && cat > /dev/null; } ||
      hata "Dosya örnekleri arşivden açılamadı"
    while IFS= read -r f; do
      [ -f "$GECICI/ornek/$f" ] || hata "Dosya örneği açılamadı: $f"
      DOSYA_ORNEK=$((DOSYA_ORNEK + 1))
    done < "$GECICI/ornekler"
    log "Dosya örnekleri tamam: $DOSYA_ORNEK dosya açıldı"
  fi
  tam_sonuc=$(simdi)
fi

jq --arg z "$(simdi)" --arg tam "$tam_sonuc" \
  '. + {dogrulandi: true, dogrulamaZamani: $z} + (if $tam != "" then {tamDeneme: $tam} else {} end)' "$META" > "$META.tmp"
chmod 600 "$META.tmp"
mv -f "$META.tmp" "$META"
liste_yaz
deneme_yaz true
DENEME_BITTI=1
