#!/bin/bash
# guvenlik-15 (24.12.2026 denetimi): "takılı" kalan (çökmeden yanıt vermeyen) program kutusunu yeniden başlatır.
# artlift-saglik-izle.timer 2 dakikada bir çağırır. Docker'ın sağlık denetimi (docker-compose.yml: api, web) art arda
# 5 kez başarısız olup kutuyu "unhealthy" işaretlediyse o kutu yeniden başlatılır.
#  - Yedek, geri dönüş ya da yayın sürüyorsa (kilit doluysa) hiçbir şey yapılmaz.
#  - Aynı kutu 30 dakikada en çok bir kez yeniden başlatılır (yeniden başlatma döngüsü olmasın).
#
#   saglik-izle.sh [--dry-run]
set -euo pipefail
A="${ARTLIFT_DIR:-/opt/artlift}"
KURU=""
[ "${1:-}" = --dry-run ] && KURU=1
[ -f "$A/docker-compose.yml" ] && [ -f "$A/.env" ] || exit 0
exec 9>"${YEDEK_KILIT:-/run/artlift-yedek.lock}"
flock -n 9 || exit 0
compose() { docker compose --project-directory "$A" -f "$A/docker-compose.yml" "$@"; }
for servis in api web; do
  kimlik="$(compose ps -q "$servis" 2>/dev/null | head -n 1 || true)"
  [ -n "$kimlik" ] || continue
  durum="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}yok{{end}}' "$kimlik" 2>/dev/null || echo yok)"
  [ "$durum" = unhealthy ] || continue
  damga="/run/artlift-saglik-$servis"
  if [ -f "$damga" ] && [ $(($(date +%s) - $(stat -c %Y "$damga"))) -lt 1800 ]; then
    echo "$servis sağlıksız, ama son 30 dakikada zaten yeniden başlatıldı; beklenecek"
    continue
  fi
  echo "$servis sağlıksız (yanıt vermiyor); yeniden başlatılıyor"
  [ -n "$KURU" ] && continue
  touch "$damga"
  compose restart -t 20 "$servis" || echo "UYARI: $servis yeniden başlatılamadı"
done
