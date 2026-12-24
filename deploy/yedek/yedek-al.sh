#!/bin/bash
# Tam, şifreli ve doğrulanmış yedek (Aşama 15). Gece 02:30'da systemd zamanlayıcısıyla, her yayından ve her geri
# dönüşten önce çağrılır. Başarıda yedeğin adını (stdout) yazar.
#
#   yedek-al.sh [--tur gece|yayin|acil|elle] [--dry-run]
#
# Arşiv: veritabanı (pg_dump -Fc) + yüklenen dosyalar + sunucu anahtarları ve ayarları + manifest, tek tar,
# gpg AES-256 ile parolalı. Yanında .sha256 ve .json (üst bilgi). Ayrıntı: docs/02-mimari.md 15.2.
set -Eeuo pipefail
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/yedek/ortak.sh
. "$BURASI/ortak.sh"

TUR=gece
while [ $# -gt 0 ]; do
  case "$1" in
    --tur) TUR="${2:-}"; shift 2 ;;
    --dry-run) KURU=1; shift ;;
    -h | --help) sed -n '2,9p' "$0"; exit 0 ;;
    *) hata "Bilinmeyen seçenek: $1" ;;
  esac
done
case "$TUR" in gece | yayin | acil | elle) ;; *) hata "Geçersiz tür: $TUR" ;; esac
[ "$PG_MODU" = yerel ] || [ "$(id -u)" = 0 ] || hata "root olarak çalıştırılmalı"
[ -s "$PAROLA_DOSYASI" ] || hata "Yedek parolası yok: $PAROLA_DOSYASI"
command -v jq >/dev/null || hata "jq kurulu değil"

AD="artlift-$(date +%Y%m%d-%H%M%S)-$TUR"
ARSIV="$YEDEK_DIZINI/$AD.tar.gpg"
META="$YEDEK_DIZINI/$AD.json"
CALISMA=""
# Gece yedeği izlenir (26 saat kuralı, dış nabız); yayın/acil/elle yedekleri ayrıca bildirmez.
IZLENEN=""
[ "$TUR" = gece ] && IZLENEN=1

basarisiz() {
  local kod="$1"
  log "Yedek alınamadı: $kod"
  [ -n "$KURU" ] && exit 1
  rm -f "$ARSIV.tmp" "$ARSIV" "$ARSIV.sha256" "$META"
  [ -n "$CALISMA" ] && rm -rf "$CALISMA"
  if [ -n "$IZLENEN" ]; then
    son_yedek_yaz basarisiz "$kod" || true
    nabiz fail
  fi
  liste_yaz || true
  exit 1
}
trap 'basarisiz BEKLENMEYEN_HATA' ERR

kilitle
[ -n "$IZLENEN" ] && nabiz start
mkdir -p "$YEDEK_DIZINI"
chmod 700 "$YEDEK_DIZINI"

veritabani_var_mi "$PG_VERITABANI" || basarisiz VERITABANI_YOK
DEPO="$(depo_yolu)"
CADDY="$(caddy_yolu)"

# --- Dosyalar tam mı, fark mı (mimari-02). Fark: yalnız tabanın alındığı andan sonra eklenen/değişen dosyalar.
# Değişiklik ölçütü ctime'dır (kopyalama, taşıma ve yedekten dönüş de günceller; mtime gibi korunamaz).
DOSYA_TURU=tam
TABAN=""
DOSYA_ANI=$(date +%s)
depo_bayt=0
fark_bayt=0
[ -n "$DEPO" ] && [ -d "$DEPO" ] && depo_bayt=$(du -sb "$DEPO" | cut -f1)
if [ "$(dosya_modu)" = artimli ] && [ -n "$DEPO" ] && [ -d "$DEPO" ]; then
  TABAN="$(taban_bul)"
  if [ -n "$TABAN" ]; then
    taban_ani=$(meta_alan "$TABAN" dosyaAni)
    fark_bayt=$(find "$DEPO" -type f ! -path "$DEPO/.geri-*" -newerct "@$((taban_ani - TABAN_PAY_SN))" -printf '%s\n' | awk '{ s += $1 } END { print s + 0 }')
    # Fark deponun yarısını geçtiyse (ör. yedekten dönüş sonrası) yeni taban daha ucuzdur.
    if [ "$fark_bayt" -le $((depo_bayt / 2)) ]; then DOSYA_TURU=fark; else TABAN=""; fi
  fi
fi

# --- Yer kontrolü: veritabanı + dosyalar (+%20 pay). Yetmezse önce temizlik, yine yetmezse yedek alınmaz.
db_bayt=$(sql postgres "SELECT pg_database_size('$PG_VERITABANI')")
dosya_bayt=$depo_bayt
[ "$DOSYA_TURU" = fark ] && dosya_bayt=$fark_bayt
gerekli=$(((db_bayt + dosya_bayt) * 12 / 10 + 50 * 1024 * 1024))
log "Gereken yer ~$((gerekli / 1024 / 1024)) MB, boş $(($(disk_bos_bayt) / 1024 / 1024)) MB (disk %$(disk_yuzde)); dosyalar: $DOSYA_TURU${TABAN:+ (taban $TABAN)}"
if [ "$(disk_bos_bayt)" -lt "$gerekli" ]; then
  [ -n "$KURU" ] && { log "[kuru] yer yetmiyor, temizlik yapılırdı"; }
  [ -z "$KURU" ] && disk_temizle "$gerekli"
  [ -n "$KURU" ] || [ "$(disk_bos_bayt)" -ge "$gerekli" ] || basarisiz DISK_YETERSIZ
fi

if [ -n "$KURU" ]; then
  log "[kuru] $AD: pg_dump ($PG_VERITABANI, ~$((db_bayt / 1024 / 1024)) MB) + dosyalar (${DEPO:-yok}, $DOSYA_TURU, ~$((dosya_bayt / 1024 / 1024)) MB) + ayarlar → $ARSIV"
  log "[kuru] ardından: sha256, doğrulama (yedek-dogrula.sh), saklama temizliği, liste"
  exit 0
fi

CALISMA="$(mktemp -d "$YEDEK_DIZINI/.calisma-XXXXXX")"

# --- Veritabanı: döküm öncesi ve sonrası sayımlar aynıysa manifest sayıları kesindir (yedek sırasında yazan olmadı).
log "Veritabanı dökümü ($PG_VERITABANI)"
satir_sayilari "$PG_VERITABANI" > "$CALISMA/sayim-once"
pg pg_dump -d "$PG_VERITABANI" -Fc -Z 6 > "$CALISMA/veritabani.dump"
satir_sayilari "$PG_VERITABANI" > "$CALISMA/sayim-sonra"
kesin=false
cmp -s "$CALISMA/sayim-once" "$CALISMA/sayim-sonra" && kesin=true
[ -s "$CALISMA/veritabani.dump" ] || basarisiz DOKUM_BOS

# --- Ayarlar ve anahtarlar (sunucu kaybolursa yeniden kurmak için)
mkdir -p "$CALISMA/ayarlar"
for f in .env.secrets .env.runtime docker-compose.yml Caddyfile surum; do
  [ -f "$ARTLIFT_DIR/$f" ] && cp -p "$ARTLIFT_DIR/$f" "$CALISMA/ayarlar/"
done
if [ -n "$CADDY" ] && [ -d "$CADDY" ]; then
  tar -cf "$CALISMA/caddy.tar" -C "$CADDY" .
fi

dosya_sayisi=0
if [ -n "$DEPO" ] && [ -d "$DEPO" ]; then
  dosya_sayisi=$(find "$DEPO" -type f ! -path "$DEPO/.geri-*" | wc -l)
else
  DEPO="$CALISMA/bos-depo"
  mkdir -p "$DEPO"
fi

surum=""
[ -f "$ARTLIFT_DIR/surum" ] && surum=$(head -c 64 "$ARTLIFT_DIR/surum")
parola_iz=$(parola_izi "$PAROLA_DOSYASI")
olusturma=$(simdi)
tablolar=$(awk '{ printf "%s\t%s\n", $1, $2 }' "$CALISMA/sayim-sonra" | jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {(.[0]): (.[1] | tonumber)}) | add // {}')
jq -n --arg ad "$AD" --arg tur "$TUR" --arg o "$olusturma" --arg s "$surum" --arg iz "$parola_iz" --arg db "$PG_VERITABANI" \
  --argjson kesin "$kesin" --argjson t "$tablolar" --argjson dosya "$dosya_sayisi" --arg host "$(hostname)" \
  --arg dt "$DOSYA_TURU" --arg taban "$TABAN" --argjson ani "$DOSYA_ANI" \
  '{surumu: 1, ad: $ad, tur: $tur, olusturma: $o, surum: $s, parolaIzi: $iz, veritabani: $db, sunucu: $host,
    sayimKesin: $kesin, tablolar: $t, dosyaSayisi: $dosya,
    dosyaTuru: $dt, dosyaTabani: (if $taban == "" then null else $taban end), dosyaAni: $ani}' > "$CALISMA/manifest.json"

# --- Tek arşiv, şifreli. Dosyalar kopyalanmadan doğrudan arşive akar ("dosyalar/" altına).
log "Arşiv ve şifreleme"
icerik=(manifest.json veritabani.dump ayarlar)
[ -f "$CALISMA/caddy.tar" ] && icerik+=(caddy.tar)
if [ "$DOSYA_TURU" = fark ]; then
  # Fark arşivi: o anki TAM dosya listesi (geri dönüşte listede olmayan silinir) + yalnız değişen dosyalar.
  (cd "$DEPO" && find . -type f ! -path './.geri-*' -print0 | LC_ALL=C sort -z) > "$CALISMA/dosya-listesi"
  { printf '.\0'; cd "$DEPO" && find . -type f ! -path './.geri-*' -newerct "@$(($(meta_alan "$TABAN" dosyaAni) - TABAN_PAY_SN))" -print0; } > "$CALISMA/.fark"
  icerik+=(dosya-listesi)
  tar -cf - -C "$CALISMA" "${icerik[@]}" \
    -C "$DEPO" --no-recursion --transform='s,^\.,dosyalar,' --null -T "$CALISMA/.fark" |
    sifrele "$ARSIV.tmp"
else
  tar -cf - -C "$CALISMA" "${icerik[@]}" \
    -C "$DEPO" --exclude='./.geri-yeni' --exclude='./.geri-eski' --transform='s,^\.,dosyalar,' . |
    sifrele "$ARSIV.tmp"
fi
rm -rf "$CALISMA"
CALISMA=""

mv "$ARSIV.tmp" "$ARSIV"
(cd "$YEDEK_DIZINI" && sha256sum "$AD.tar.gpg" > "$AD.tar.gpg.sha256")
boyut=$(stat -c %s "$ARSIV")
jq -n --arg ad "$AD" --arg tur "$TUR" --arg o "$olusturma" --arg s "$surum" --arg iz "$parola_iz" \
  --argjson boyut "$boyut" --arg sha "$(cut -d' ' -f1 "$ARSIV.sha256")" --argjson kesin "$kesin" --argjson t "$tablolar" \
  --argjson dosya "$dosya_sayisi" --arg dt "$DOSYA_TURU" --arg taban "$TABAN" --argjson ani "$DOSYA_ANI" \
  '{ad: $ad, tur: $tur, olusturma: $o, surum: $s, parolaIzi: $iz, boyut: $boyut, sha256: $sha, dogrulandi: false,
    sayimKesin: $kesin, dosyaSayisi: $dosya, tablolar: $t,
    dosyaTuru: $dt, dosyaTabani: (if $taban == "" then null else $taban end), dosyaAni: $ani}' > "$META"
chmod 600 "$ARSIV" "$ARSIV.sha256" "$META"

# --- Doğrulama: denenmemiş yedek "doğrulandı" sayılmaz.
if ! "$BURASI/yedek-dogrula.sh" "$ARSIV"; then
  basarisiz DOGRULAMA_BASARISIZ
fi
trap - ERR

# --- İkinci kopya (sunucu dışına; hedef tanımlı değilse hiçbir şey yapmaz, hata yedeği geçersiz kılmaz)
dis_kopya_gonder "$AD" || true

saklama_temizle
liste_yaz
[ -n "$IZLENEN" ] && { son_yedek_yaz basarili; nabiz; }
log "Yedek tamam: $AD ($((boyut / 1024 / 1024)) MB)"
printf '%s\n' "$AD"
