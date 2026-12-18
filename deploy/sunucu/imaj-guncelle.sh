#!/bin/bash
# Aşama 15: PostgreSQL (ana sürüm 17 sabit) ve Caddy imajlarının güvenlik güncellemesi (pazar 03:30,
# artlift-imaj-guncelle.timer). Yeni imaj geldiyse kapsayıcılar yeniden oluşturulur ve sağlık kontrol edilir.
# Ardından kullanılmayan imaj ve derleme artıkları temizlenir (artlift-app: current/onceki korunur).
set -euo pipefail
# shellcheck source=deploy/yedek/ortak.sh disable=SC1091
. /opt/artlift/bin/yedek/ortak.sh
kilitle 3600
[ -f "$ARTLIFT_DIR/.env" ] || hata "Henüz yayın yapılmamış"
imajlar() { docker image inspect -f '{{.Id}}' postgres:17-alpine caddy:2-alpine 2>/dev/null || true; }
once="$(imajlar)"
compose pull -q postgres caddy
if [ "$(imajlar)" != "$once" ]; then
  log "Yeni imaj geldi; postgres ve caddy yeniden oluşturuluyor"
  compose up -d --wait postgres
  compose up -d caddy
  saglikli_mi 180 || log "UYARI: güncellemeden sonra uygulama sağlıklı değil"
else
  log "İmajlar güncel"
fi
docker image prune -f >/dev/null || true
docker builder prune -f --filter until=168h >/dev/null || true
