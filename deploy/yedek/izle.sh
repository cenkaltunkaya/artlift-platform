#!/bin/bash
# Saatlik yedek ve disk kontrolü (Aşama 15, `artlift-yedek-izle.timer`).
#  - Son başarılı gece yedeği 26 saatten eskiyse dış nabız servisine "hata" bildirir (API ayrıca sahibe SMS atar).
#  - Disk %DISK_ESIK'i geçtiyse temizlik yapar (Docker artıkları, eski yedekler; son 7 gece yedeği kalır).
#  - Disk doluluğunu durum dosyalarına yazar (panel ve API uyarısı için).
#  - İkinci (sunucu dışı) kopya hedefinin tanımlı olup olmadığını durum dosyasına işler (mimari-01).
#
#   izle.sh [--dry-run]
set -Eeuo pipefail
BURASI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=deploy/yedek/ortak.sh
. "$BURASI/ortak.sh"
[ "${1:-}" = --dry-run ] && KURU=1
mkdir -p "$YEDEK_DIZINI" "$DURUM_DIZINI"

yuzde=$(disk_yuzde)
if [ "$yuzde" -ge "$DISK_ESIK" ]; then
  log "Disk %$yuzde (eşik %$DISK_ESIK)"
  if [ -n "$KURU" ]; then log "[kuru] disk temizliği yapılırdı"; else kilitle 600 && disk_temizle; fi
fi

durum="$DURUM_DIZINI/son-yedek.json"
if [ -f "$durum" ]; then
  son=$(jq -r '.sonBasari // empty' "$durum")
  if [ -z "$son" ] || [ $(($(date +%s) - $(date -d "$son" +%s))) -gt $((26 * 3600)) ]; then
    log "Uyarı: son başarılı gece yedeği ${son:-yok} (26 saatten eski)"
    nabiz fail
  fi
  if [ -z "$KURU" ]; then
    jq --argjson d "$(disk_yuzde)" --arg z "$(simdi)" '. + {disk: $d, diskKontrol: $z}' "$durum" | json_yaz "$durum"
  fi
fi
[ -z "$KURU" ] && { dis_kopya_durum_guncelle || true; }
liste_yaz
