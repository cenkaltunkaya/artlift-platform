#!/bin/bash
# Bir sürümü yayına alır: derle, veritabanını güncelle, yeniden başlat, kontrol et.
set -euo pipefail
SHA="${1:?sürüm}"
REL="/opt/artlift/releases/$SHA"
cd /opt/artlift
cp "$REL"/deploy/{docker-compose.yml,Caddyfile,postgres-init.sh,backup.sh} .
chmod +x postgres-init.sh backup.sh
umask 077
cat .env.secrets .env.runtime > .env
set -a; . ./.env; set +a

echo "== Derleme ($SHA)"
if [ -z "${SKIP_BUILD:-}" ]; then  # SKIP_BUILD: yalnızca yerel denemede, imaj önceden derlendiyse
  docker build -q -f "$REL/deploy/Dockerfile" -t "artlift-app:$SHA" \
    --build-arg NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="${GOOGLE_MAPS_API_KEY:-}" "$REL"
fi
docker tag "artlift-app:$SHA" artlift-app:current

# Anlık bildirim (web push) anahtarları: sunucuda bir kez üretilir, sunucudan dışarı çıkmaz.
if ! grep -q '^VAPID_PRIVATE_KEY=' .env.secrets; then
  if docker run --rm -w /app/apps/api "artlift-app:$SHA" node -e \
    "const k=require('web-push').generateVAPIDKeys();console.log('VAPID_PUBLIC_KEY='+k.publicKey+'\nVAPID_PRIVATE_KEY='+k.privateKey)" > .vapid.tmp \
    && grep -q '^VAPID_PRIVATE_KEY=.' .vapid.tmp; then
    cat .vapid.tmp >> .env.secrets
    cat .env.secrets .env.runtime > .env
    set -a; . ./.env; set +a
  else
    echo "UYARI: anlık bildirim anahtarları üretilemedi; anlık bildirim kapalı kalacak"
  fi
  rm -f .vapid.tmp
fi

echo "== Veritabanı"
docker compose up -d --wait postgres
docker compose run --rm --no-deps -T api sh -c \
  'node_modules/.bin/prisma migrate deploy && if [ -n "$SEED_OWNER_PHONE" ]; then node dist/seed.js; fi'

echo "== Başlatma"
docker compose up -d --remove-orphans

check() { docker compose exec -T "$1" node -e "fetch('$2').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; }
ok=0
for i in $(seq 1 45); do
  if check api http://localhost:4000/api/v1/health && check web http://localhost:3000/login; then ok=1; break; fi
  sleep 2
done
if [ "$ok" != 1 ]; then
  echo "!! Uygulama ayağa kalkmadı"
  docker compose ps
  docker compose logs --tail 60 api web
  exit 1
fi

# Günlük yedek (gece 03:30, Türkiye saati = 00:30 UTC)
echo "30 0 * * * root /opt/artlift/backup.sh >> /opt/artlift/backups/yedek.log 2>&1" > /etc/cron.d/artlift-yedek

# Eski sürümleri temizle (son 3 kalır)
ls -1dt releases/*/ | tail -n +4 | xargs -r rm -rf
docker images --format '{{.Repository}}:{{.Tag}}' artlift-app | grep -v -e ':current$' -e ":$SHA\$" | xargs -r docker rmi -f >/dev/null 2>&1 || true
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true

docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "== Yayında: https://$DOMAIN ($SHA)"
