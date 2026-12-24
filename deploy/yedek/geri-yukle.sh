#!/bin/bash
# Sistemi seçilen yedeğin anına döndürür (Aşama 15, "tek tuşla geri dönüş"). Panelden gelen istekle
# (istek-isle.sh), başarısız yayında (deploy.sh) veya elle çalışır. Ayrıntı: docs/02-mimari.md 15.3.
#
#   geri-yukle.sh <yedek adı> --evet [--sebep panel|yayin|elle|kurtarma] [--istek-id uuid] [--tenant slug]
#                 [--kullanici uuid] [--acil-yedek-yok] [--dry-run]
#
# Adımlar: bakım sayfası → api/web durur → acil yedek → veritabanı yeni adla yüklenir ve adlar takas edilir →
# dosyalar yer değiştirir → migration → servisler → sağlık kontrolü. Başarısızlıkta takas ve dosyalar geri alınır;
# o da sağlıklı değilse acil yedekten yükleme denenir. Program sürümü değişmez (yalnız veri).
set -Eeuo pipefail
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/yedek/ortak.sh
. "$BURASI/ortak.sh"

AD=""
EVET=""
SEBEP=elle
ISTEK_ID=""
TENANT=""
KULLANICI=""
ACIL_YEDEK=1
while [ $# -gt 0 ]; do
  case "$1" in
    --evet) EVET=1; shift ;;
    --sebep) SEBEP="${2:-}"; shift 2 ;;
    --istek-id) ISTEK_ID="${2:-}"; shift 2 ;;
    --tenant) TENANT="${2:-}"; shift 2 ;;
    --kullanici) KULLANICI="${2:-}"; shift 2 ;;
    --acil-yedek-yok) ACIL_YEDEK=""; shift ;;
    --dry-run) KURU=1; shift ;;
    -h | --help) sed -n '2,12p' "$0"; exit 0 ;;
    -*) hata "Bilinmeyen seçenek: $1" ;;
    *) AD="${1%.tar.gpg}"; shift ;;
  esac
done
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
[[ "$AD" =~ $ADIM_RE ]] || hata "Geçersiz yedek adı: ${AD:-boş}"
case "$SEBEP" in panel | yayin | elle | kurtarma) ;; *) hata "Geçersiz sebep: $SEBEP" ;; esac
[ -z "$ISTEK_ID" ] || [[ "$ISTEK_ID" =~ $UUID_RE ]] || hata "Geçersiz istek kimliği"
[ -z "$KULLANICI" ] || [[ "$KULLANICI" =~ $UUID_RE ]] || hata "Geçersiz kullanıcı kimliği"
[ -z "$TENANT" ] || [[ "$TENANT" =~ ^[a-z0-9-]{1,40}$ ]] || hata "Geçersiz firma"
[ -n "$EVET" ] || [ -n "$KURU" ] || hata "Geri dönüş canlı veriyi değiştirir; onay için --evet gerekir"
[ "$PG_MODU" = yerel ] || [ "$(id -u)" = 0 ] || hata "root olarak çalıştırılmalı"
[ -n "$ISTEK_ID" ] || ISTEK_ID="$(cat /proc/sys/kernel/random/uuid)"

ARSIV="$YEDEK_DIZINI/$AD.tar.gpg"
META="$YEDEK_DIZINI/$AD.json"
[ -f "$ARSIV" ] && [ -f "$META" ] || hata "Yedek bulunamadı: $AD"
[ "$(jq -r '.dogrulandi // false' "$META")" = true ] || hata "Yedek doğrulanmamış: $AD"

DEPO="$(depo_yolu)"
YENI_DB="${PG_VERITABANI}_geri"
ESKI_DB="${PG_VERITABANI}_eski_$(date +%Y%m%d%H%M%S)"
BASLANGIC="$(simdi)"
ACIL_AD=""
TAKAS=""
DOSYA_TAKAS=""
HATA_KODU=""

if [ -n "$KURU" ]; then
  log "[kuru] $AD ($SEBEP): bakım sayfası, api/web durdur, ${ACIL_YEDEK:+acil yedek, }$YENI_DB yükle, $PG_VERITABANI ↔ $ESKI_DB takas,"
  log "[kuru] dosyalar (${DEPO:-yok}) yer değiştir, kuyruktaki eski mesajları iptal, migration, başlat, sağlık kontrolü"
  exit 0
fi

ilerleme() { # $1 adım, $2 yüzde, $3 durum (CALISIYOR|BASARILI|BASARISIZ)
  local durum="${3:-CALISIYOR}" z
  z=$(simdi)
  mkdir -p "$DURUM_DIZINI" "$BAKIM_DIZINI"
  jq -n --arg id "$ISTEK_ID" --arg ad "$AD" --arg sebep "$SEBEP" --arg d "$durum" --arg a "$1" --argjson y "$2" \
    --arg b "$BASLANGIC" --arg z "$z" --arg h "$HATA_KODU" \
    '{id: $id, ad: $ad, sebep: $sebep, durum: $d, adim: $a, yuzde: $y, baslangic: $b, guncelleme: $z}
     + (if $d != "CALISIYOR" then {bitis: $z} else {} end) + (if $h != "" then {hata: $h} else {} end)' |
    json_yaz "$DURUM_DIZINI/geri-yukleme.json"
  # Bakım sayfasına giden kopya: yedek adı ve kişi bilgisi yok.
  jq -n --arg d "$durum" --arg a "$1" --argjson y "$2" --arg z "$z" '{durum: $d, adim: $a, yuzde: $y, guncelleme: $z}' |
    json_yaz "$BAKIM_DIZINI/durum.json"
  log "[$2%] $1"
}

bakim_ac() { mkdir -p "$BAKIM_DIZINI"; touch "$BAKIM_DIZINI/AKTIF"; }
bakim_kapat() { rm -f "$BAKIM_DIZINI/AKTIF"; }
servis_durdur() { [ "$SERVIS_MODU" = yok ] || compose stop api web; }
servis_baslat() { [ "$SERVIS_MODU" = yok ] || compose up -d api web; }

sonuc_yaz() { # $1 = BASARILI | BASARISIZ, $2 = geri alındı mı (true/false)
  mkdir -p "$DURUM_DIZINI/sonuclar"
  jq -n --arg id "$ISTEK_ID" --arg ad "$AD" --arg o "$(jq -r .olusturma "$META")" --arg sebep "$SEBEP" --arg s "$1" \
    --argjson geri "$2" --arg acil "$ACIL_AD" --arg b "$BASLANGIC" --arg z "$(simdi)" --arg t "$TENANT" --arg u "$KULLANICI" \
    --arg h "$HATA_KODU" \
    '{id: $id, ad: $ad, yedekZamani: $o, sebep: $sebep, sonuc: $s, geriAlindi: $geri, acilYedek: (if $acil == "" then null else $acil end),
      baslangic: $b, bitis: $z, tenant: (if $t == "" then null else $t end), kullanici: (if $u == "" then null else $u end),
      hata: (if $h == "" then null else $h end)}' | json_yaz "$DURUM_DIZINI/sonuclar/$ISTEK_ID.json"
}

# --- Adımlar. Her biri başarısızlıkta HATA_KODU yazıp 1 döner (set -e "if" içinde çalışmadığı için açıkça).
veritabani_yukle() {
  sql postgres "DROP DATABASE IF EXISTS $YENI_DB" >/dev/null || return 1
  sql postgres "CREATE DATABASE $YENI_DB OWNER $PG_KULLANICI" >/dev/null || return 1
  # pg_restore akışın sonunu okumayabilir; kalan boşa okunur (yoksa gpg "broken pipe" ile hata sayılır).
  coz "$ARSIV" | tar -xOf - veritabani.dump | { pg pg_restore -d "$YENI_DB" --exit-on-error --single-transaction && cat > /dev/null; } || return 1
}

veritabani_takas() {
  local uygulama_rolu
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$PG_VERITABANI', '$YENI_DB') AND pid <> pg_backend_pid()" >/dev/null || true
  sql postgres "ALTER DATABASE $PG_VERITABANI RENAME TO $ESKI_DB" >/dev/null || return 1
  TAKAS=1
  sql postgres "ALTER DATABASE $YENI_DB RENAME TO $PG_VERITABANI" >/dev/null || return 1
  TAKAS=2
  uygulama_rolu=$(sql postgres "SELECT count(*) FROM pg_roles WHERE rolname = 'artlift_app'")
  if [ "$uygulama_rolu" = 1 ]; then
    sql postgres "GRANT CONNECT ON DATABASE $PG_VERITABANI TO artlift_app" >/dev/null || return 1
  fi
  # Yedekten sonra zaten gönderilmiş olabilecek, vakti geçmiş bekleyen mesajlar tekrar gönderilmez.
  if [ "$(sql "$PG_VERITABANI" "SELECT to_regclass('public.message') IS NOT NULL")" = t ]; then
    sql "$PG_VERITABANI" "UPDATE message SET status = 'CANCELLED', skip_reason = 'RESTORED_FROM_BACKUP' WHERE status IN ('QUEUED', 'SENDING') AND next_attempt_at <= now()" >/dev/null || return 1
  fi
}

veritabani_takas_geri() {
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$PG_VERITABANI', '$ESKI_DB') AND pid <> pg_backend_pid()" >/dev/null || true
  if [ "$TAKAS" = 2 ]; then
    sql postgres "ALTER DATABASE $PG_VERITABANI RENAME TO ${YENI_DB}_hatali" >/dev/null || return 1
  fi
  if [ -n "$TAKAS" ]; then
    sql postgres "ALTER DATABASE $ESKI_DB RENAME TO $PG_VERITABANI" >/dev/null || return 1
  fi
  sql postgres "DROP DATABASE IF EXISTS ${YENI_DB}_hatali" >/dev/null || true
  sql postgres "DROP DATABASE IF EXISTS $YENI_DB" >/dev/null || true
  TAKAS=""
}

dosyalar_yukle() {
  [ -n "$DEPO" ] && [ -d "$DEPO" ] || { log "Dosya deposu yok, atlandı"; return 0; }
  rm -rf "$DEPO/.geri-yeni" "$DEPO/.geri-eski"
  mkdir -p "$DEPO/.geri-yeni" "$DEPO/.geri-eski"
  # mimari-02: dosyaları "fark" olan yedekte önce taban açılır, üstüne fark; o andaki listede olmayan dosyalar silinir.
  local tur taban
  tur="$(coz "$ARSIV" | { tar -xOf - manifest.json && cat > /dev/null; } | jq -r '.dosyaTuru // "tam"')" || return 1
  if [ "$tur" = fark ]; then
    taban="$(coz "$ARSIV" | { tar -xOf - manifest.json && cat > /dev/null; } | jq -r '.dosyaTabani // empty')" || return 1
    [[ "$taban" =~ $ADIM_RE ]] && [ -f "$YEDEK_DIZINI/$taban.tar.gpg" ] || { log "Dosya tabanı yok: ${taban:-?}"; return 1; }
    (cd "$YEDEK_DIZINI" && sha256sum --status -c "$taban.tar.gpg.sha256") || { log "Dosya tabanı bozuk: $taban"; return 1; }
    coz "$YEDEK_DIZINI/$taban.tar.gpg" | tar -xf - -C "$DEPO/.geri-yeni" --strip-components=1 --same-owner dosyalar || return 1
  fi
  coz "$ARSIV" | tar -xf - -C "$DEPO/.geri-yeni" --strip-components=1 --same-owner dosyalar || return 1
  if [ "$tur" = fark ]; then
    local liste eksik
    liste="$(mktemp)"
    coz "$ARSIV" | { tar -xOf - dosya-listesi && cat > /dev/null; } > "$liste" || { rm -f "$liste"; return 1; }
    # Listede olup açılanlarda olmayan dosya varsa dönüş eksik olur: dur.
    eksik=$(LC_ALL=C comm -z -23 "$liste" <(cd "$DEPO/.geri-yeni" && find . -type f -print0 | LC_ALL=C sort -z) | tr -cd '\0' | wc -c)
    if [ "$eksik" != 0 ]; then
      log "Taban + fark dosya listesini karşılamıyor ($eksik dosya eksik)"
      rm -f "$liste"
      return 1
    fi
    (cd "$DEPO/.geri-yeni" && LC_ALL=C comm -z -13 "$liste" <(find . -type f -print0 | LC_ALL=C sort -z) | xargs -0 -r rm -f --) || { rm -f "$liste"; return 1; }
    (cd "$DEPO/.geri-yeni" && find . -mindepth 1 -type d -empty -delete) || true
    rm -f "$liste"
  fi
  DOSYA_TAKAS=1
  find "$DEPO" -mindepth 1 -maxdepth 1 ! -name .geri-yeni ! -name .geri-eski -exec mv -t "$DEPO/.geri-eski" {} + || return 1
  find "$DEPO/.geri-yeni" -mindepth 1 -maxdepth 1 -exec mv -t "$DEPO" {} + || return 1
  rmdir "$DEPO/.geri-yeni"
  DOSYA_TAKAS=2
}

dosyalar_geri() {
  [ -n "$DOSYA_TAKAS" ] || { rm -rf "$DEPO/.geri-yeni" "$DEPO/.geri-eski"; return 0; }
  mkdir -p "$DEPO/.geri-yeni"
  find "$DEPO" -mindepth 1 -maxdepth 1 ! -name .geri-yeni ! -name .geri-eski -exec mv -t "$DEPO/.geri-yeni" {} + || return 1
  find "$DEPO/.geri-eski" -mindepth 1 -maxdepth 1 -exec mv -t "$DEPO" {} + || return 1
  rm -rf "$DEPO/.geri-yeni" "$DEPO/.geri-eski"
  DOSYA_TAKAS=""
}

migration() {
  [ "$SERVIS_MODU" = yok ] && return 0
  # Güvenlik incelemesi madde 12: migration, tablo sahibi şifresini taşıyan tek seferlik `migrate` kapsayıcısında
  # çalışır (api kapsayıcısında artık yok). Eski compose dosyasında `migrate` yoksa eski yol (api) kullanılır.
  local servis=api
  if grep -q '^  migrate:' "$ARTLIFT_DIR/docker-compose.yml" 2>/dev/null; then servis=migrate; fi
  compose run --rm --no-deps -T "$servis" node_modules/.bin/prisma migrate deploy
}

uygula() {
  ilerleme BAKIM 5
  bakim_ac
  ilerleme DURDURMA 10
  servis_durdur || { HATA_KODU=SERVIS_DURDURULAMADI; return 1; }
  if [ -n "$ACIL_YEDEK" ]; then
    ilerleme ACIL_YEDEK 15
    if ACIL_AD=$(KILIT_ALINDI=1 "$BURASI/yedek-al.sh" --tur acil | tail -n 1) && [ -n "$ACIL_AD" ]; then
      log "Acil yedek: $ACIL_AD"
    else
      ACIL_AD=""
      # Panelden dönüşte acil yedek şarttır. Başarısız yayında yayın öncesi yedek zaten taban kabul edilir.
      if [ "$SEBEP" = yayin ]; then
        log "Uyarı: acil yedek alınamadı, yayın öncesi yedekle devam ediliyor"
      else
        HATA_KODU=ACIL_YEDEK_ALINAMADI
        return 2
      fi
    fi
  fi
  ilerleme ANAHTAR 35
  local yedek_anahtar simdiki_anahtar
  yedek_anahtar=$(coz "$ARSIV" | tar -xOf - ayarlar/.env.secrets 2>/dev/null | sed -n 's/^ENCRYPTION_KEY=//p' | tail -n 1 || true)
  simdiki_anahtar=$(ayar ENCRYPTION_KEY)
  if [ -n "$yedek_anahtar" ] && [ -n "$simdiki_anahtar" ] && [ "$yedek_anahtar" != "$simdiki_anahtar" ]; then
    HATA_KODU=ANAHTAR_FARKLI
    return 2
  fi
  ilerleme VERITABANI 40
  veritabani_yukle || { HATA_KODU=VERITABANI_YUKLENEMEDI; return 2; }
  ilerleme VERITABANI 60
  veritabani_takas || { HATA_KODU=VERITABANI_TAKAS; return 1; }
  ilerleme DOSYALAR 70
  dosyalar_yukle || { HATA_KODU=DOSYALAR_YUKLENEMEDI; return 1; }
  ilerleme GUNCELLEME 80
  migration || { HATA_KODU=MIGRATION; return 1; }
  ilerleme BASLATMA 85
  servis_baslat || { HATA_KODU=SERVIS_BASLATILAMADI; return 1; }
  ilerleme SAGLIK 90
  saglikli_mi 120 || { HATA_KODU=SAGLIK_KONTROLU; return 1; }
  return 0
}

geri_al() {
  ilerleme GERI_ALMA 92 CALISIYOR
  servis_durdur || true
  local ok=1
  dosyalar_geri || ok=""
  veritabani_takas_geri || ok=""
  servis_baslat || ok=""
  if [ -n "$ok" ] && saglikli_mi 120; then
    log "Dönüş öncesi hâle geri alındı"
    return 0
  fi
  # Son çare: acil yedekten yükleme (yeni acil yedek alınmaz).
  if [ -n "$ACIL_AD" ]; then
    log "Geri alma sağlıklı değil; acil yedekten yükleniyor: $ACIL_AD"
    if KILIT_ALINDI=1 "$0" "$ACIL_AD" --evet --sebep kurtarma --acil-yedek-yok ${TENANT:+--tenant "$TENANT"}; then
      return 0
    fi
  fi
  return 1
}

kilitle 60
log "Geri dönüş başlıyor: $AD (sebep: $SEBEP, istek: $ISTEK_ID)"
trap 'bakim_kapat' EXIT
set +e
uygula
kod=$?
set -e

if [ "$kod" = 0 ]; then
  ilerleme TEMIZLIK 97
  sql postgres "DROP DATABASE IF EXISTS $ESKI_DB" >/dev/null || log "Uyarı: eski veritabanı silinemedi ($ESKI_DB)"
  [ -n "$DEPO" ] && rm -rf "$DEPO/.geri-eski"
  bakim_kapat
  ilerleme BITTI 100 BASARILI
  sonuc_yaz BASARILI false
  liste_yaz
  log "Geri dönüş tamam: $AD"
  exit 0
fi

log "Geri dönüş başarısız: $HATA_KODU"
geri_alindi=false
if [ "$kod" = 2 ]; then
  # Canlı veriye dokunulmadan durdu: yalnız servisler açılır.
  rm -rf "$DEPO/.geri-yeni" "$DEPO/.geri-eski" 2>/dev/null || true
  sql postgres "DROP DATABASE IF EXISTS $YENI_DB" >/dev/null 2>&1 || true
  servis_baslat || true
  saglikli_mi 120 && geri_alindi=true
elif geri_al; then
  geri_alindi=true
fi
bakim_kapat
ilerleme BITTI 100 BASARISIZ
sonuc_yaz BASARISIZ "$geri_alindi"
liste_yaz
exit 1
