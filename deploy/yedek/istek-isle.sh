#!/bin/bash
# Panelden gelen geri dönüş isteklerini işler (Aşama 15). systemd `artlift-geri-yukleme.path` birimi
# /opt/artlift/yedek-istek/*.json görünce çalıştırır. API bu dizine yalnız istek bırakabilir; komut veya yol
# gönderemez. "yeni-yedek" adlı istek geri dönüş değil, "şimdi yedek al" demektir (guvenlik-24). Her istek: biçim + HMAC imzası + süre + tekrar + yedeğin varlığı/doğrulanmışlığı denetlenir.
#
#   istek-isle.sh [--dry-run]
set -Eeuo pipefail
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/yedek/ortak.sh
. "$BURASI/ortak.sh"
[ "${1:-}" = --dry-run ] && KURU=1

UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
ARSIV_DIZINI="$DURUM_DIZINI/istekler"
ISLENEN="$DURUM_DIZINI/islenen-istekler.txt"
mkdir -p "$ARSIV_DIZINI"
touch "$ISLENEN"

reddet() { # $1 dosya, $2 kimlik (güvenilmez olabilir), $3 hata kodu
  local id="$2"
  log "İstek reddedildi ($3): $(basename "$1")"
  [ -n "$KURU" ] && return 0
  [[ "$id" =~ $UUID_RE ]] || id="$(cat /proc/sys/kernel/random/uuid)"
  mv -f "$1" "$ARSIV_DIZINI/reddedilen-$id.json" 2>/dev/null || rm -f "$1"
  mkdir -p "$DURUM_DIZINI/sonuclar"
  jq -n --arg id "$id" --arg h "$3" --arg z "$(simdi)" \
    '{id: $id, sebep: "panel", sonuc: "REDDEDILDI", hata: $h, geriAlindi: false, bitis: $z, tenant: null, kullanici: null}' |
    json_yaz "$DURUM_DIZINI/sonuclar/$id.json"
}

imza() {
  local anahtar="$1" mesaj="$2"
  # Anahtar komut satırına yazılmaz (ps ile görünmesin); ortam değişkeniyle verilir.
  printf '%s' "$mesaj" | K="$anahtar" python3 -I -c 'import hashlib, hmac, os, sys; print(hmac.new(os.environ["K"].encode(), sys.stdin.buffer.read(), hashlib.sha256).hexdigest())'
}

ON_YEDEK="$DURUM_DIZINI/on-yedek"
on_yedek_yaz() { # $1 kimlik, $2 durum (CALISIYOR|BASARILI|BASARISIZ), $3 yedek adı, $4 hata kodu
  mkdir -p "$ON_YEDEK"
  jq -n --arg id "$1" --arg d "$2" --arg ad "${3:-}" --arg h "${4:-}" --arg z "$(simdi)" \
    '{id: $id, durum: $d, ad: (if $ad == "" then null else $ad end), hata: (if $h == "" then null else $h end), zaman: $z}' |
    json_yaz "$ON_YEDEK/$1.json"
}

yedek_istegi() { # dosya v id tenant kullanici olusturma bitis sig
  local f="$1" v="$2" id="$3" tenant="$4" kullanici="$5" olusturma="$6" bitis="$7" sig="$8" anahtar beklenen ad
  # Geçersiz istek sessizce silinir (geri dönüş sonucu gibi bildirilmez); API yanıt gelmeyince "alınamadı" der.
  if [ "$v" != 1 ] || ! [[ "$id" =~ $UUID_RE ]] || ! [[ "$tenant" =~ ^[a-z0-9-]{1,40}$ ]] || ! [[ "$kullanici" =~ $UUID_RE ]] ||
    ! [[ "$sig" =~ ^[0-9a-f]{64}$ ]] || ! date -d "$olusturma" >/dev/null 2>&1 || ! date -d "$bitis" >/dev/null 2>&1; then
    log "Yedek isteği reddedildi (BICIM)"
    [ -n "$KURU" ] || rm -f "$f"
    return 0
  fi
  anahtar="$(ayar BACKUP_REQUEST_SECRET)"
  beklenen="$(imza "$anahtar" "v1|$id|yeni-yedek|$tenant|$kullanici|$olusturma|$bitis")"
  if [ -z "$anahtar" ] || [ "$(printf '%s' "$beklenen" | sha256sum)" != "$(printf '%s' "$sig" | sha256sum)" ] ||
    [ "$(date -d "$bitis" +%s)" -lt "$(date +%s)" ] || grep -qx "$id" "$ISLENEN"; then
    log "Yedek isteği reddedildi (imza, süre ya da tekrar): $id"
    [ -n "$KURU" ] || rm -f "$f"
    return 0
  fi
  log "Yedek isteği: $id (firma $tenant)"
  if [ -n "$KURU" ]; then
    "$BURASI/yedek-al.sh" --tur elle --dry-run
    return 0
  fi
  echo "$id" >> "$ISLENEN"
  mv -f "$f" "$ARSIV_DIZINI/$id.json"
  [ -d "$ON_YEDEK" ] && find "$ON_YEDEK" -name '*.json' -mtime +2 -delete
  on_yedek_yaz "$id" CALISIYOR
  if ad="$("$BURASI/yedek-al.sh" --tur elle | tail -n 1)" && [[ "$ad" =~ $ADIM_RE ]]; then
    on_yedek_yaz "$id" BASARILI "$ad"
  else
    on_yedek_yaz "$id" BASARISIZ "" YEDEK_ALINAMADI
  fi
}

shopt -s nullglob
for f in "$ISTEK_DIZINI"/*.json; do
  [ -f "$f" ] && [ ! -L "$f" ] || { rm -f "$f"; continue; }
  if [ "$(stat -c %s "$f")" -gt 4096 ]; then reddet "$f" "" BICIM; continue; fi
  if ! jq -e 'type == "object"' "$f" >/dev/null 2>&1; then reddet "$f" "" BICIM; continue; fi
  v=$(jq -r '.v // empty' "$f")
  id=$(jq -r '.id // empty' "$f")
  ad=$(jq -r '.backup // empty' "$f")
  tenant=$(jq -r '.tenant // empty' "$f")
  kullanici=$(jq -r '.userId // empty' "$f")
  olusturma=$(jq -r '.createdAt // empty' "$f")
  bitis=$(jq -r '.expiresAt // empty' "$f")
  sig=$(jq -r '.sig // empty' "$f")

  # guvenlik-24: "şimdi yedek al" isteği (toplu temizlikten hemen önce). Geri dönüş değildir; hiçbir şeyi değiştirmez.
  if [ "$ad" = yeni-yedek ]; then
    yedek_istegi "$f" "$v" "$id" "$tenant" "$kullanici" "$olusturma" "$bitis" "$sig"
    continue
  fi

  if [ "$v" != 1 ] || ! [[ "$id" =~ $UUID_RE ]] || ! [[ "$ad" =~ $ADIM_RE ]] || ! [[ "$tenant" =~ ^[a-z0-9-]{1,40}$ ]] ||
    ! [[ "$kullanici" =~ $UUID_RE ]] || ! [[ "$sig" =~ ^[0-9a-f]{64}$ ]] ||
    ! date -d "$olusturma" >/dev/null 2>&1 || ! date -d "$bitis" >/dev/null 2>&1; then
    reddet "$f" "$id" BICIM
    continue
  fi
  anahtar="$(ayar BACKUP_REQUEST_SECRET)"
  if [ -z "$anahtar" ]; then reddet "$f" "$id" ANAHTAR_YOK; continue; fi
  beklenen="$(imza "$anahtar" "v1|$id|$ad|$tenant|$kullanici|$olusturma|$bitis")"
  # Özetlerin özeti karşılaştırılır (karşılaştırma süresi imzaya bağlı değişmez).
  if [ "$(printf '%s' "$beklenen" | sha256sum)" != "$(printf '%s' "$sig" | sha256sum)" ]; then
    reddet "$f" "$id" IMZA_GECERSIZ
    continue
  fi
  if [ "$(date -d "$bitis" +%s)" -lt "$(date +%s)" ]; then reddet "$f" "$id" SURESI_DOLMUS; continue; fi
  if grep -qx "$id" "$ISLENEN"; then reddet "$f" "$id" TEKRAR; continue; fi
  if [ ! -f "$YEDEK_DIZINI/$ad.tar.gpg" ] || [ ! -f "$YEDEK_DIZINI/$ad.json" ]; then reddet "$f" "$id" YEDEK_YOK; continue; fi
  if [ "$(jq -r '.dogrulandi // false' "$YEDEK_DIZINI/$ad.json")" != true ]; then reddet "$f" "$id" YEDEK_DOGRULANMAMIS; continue; fi

  log "Geçerli istek: $id → $ad (firma $tenant)"
  if [ -n "$KURU" ]; then
    "$BURASI/geri-yukle.sh" "$ad" --dry-run
    continue
  fi
  echo "$id" >> "$ISLENEN"
  mv -f "$f" "$ARSIV_DIZINI/$id.json"
  # Sonuç (başarılı/başarısız) geri-yukle.sh tarafından sonuclar/<id>.json'a yazılır; API okuyup bildirir.
  "$BURASI/geri-yukle.sh" "$ad" --evet --sebep panel --istek-id "$id" --tenant "$tenant" --kullanici "$kullanici" || true
done
