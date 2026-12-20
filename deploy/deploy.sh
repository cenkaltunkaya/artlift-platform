#!/bin/bash
# Bir sürümü yayına alır: derle, yayın öncesi yedek, veritabanını güncelle, yeniden başlat, kontrol et.
# Migration veya sağlık kontrolü başarısızsa önceki sürüme ve yayın öncesi yedeğe döner (Aşama 15, mimari 15.5).
set -euo pipefail
SHA="${1:?sürüm}"
REL="/opt/artlift/releases/$SHA"
YEDEK=/opt/artlift/bin/yedek
cd /opt/artlift
cp "$REL"/deploy/{docker-compose.yml,Caddyfile,postgres-init.sh} .
chmod +x postgres-init.sh
rm -f backup.sh  # Aşama 15 öncesi yedek betiği (yerini bin/yedek/ aldı)
umask 077
cat .env.secrets .env.runtime > .env
set -a
# shellcheck disable=SC1091
. ./.env
set +a

# Yayın, gece yedeği ve panelden geri dönüş aynı anda çalışmaz.
exec 9>/run/artlift-yedek.lock
flock -w 1800 9 || { echo "!! Başka bir yedek veya geri dönüş sürüyor; yayın 30 dakika bekledi, iptal"; exit 1; }
export KILIT_ALINDI=1

echo "== Derleme ($SHA)"
if [ -z "${SKIP_BUILD:-}" ]; then  # SKIP_BUILD: yalnızca yerel denemede, imaj önceden derlendiyse
  docker build -q -f "$REL/deploy/Dockerfile" -t "artlift-app:$SHA" \
    --build-arg NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="${GOOGLE_MAPS_API_KEY:-}" "$REL"
fi

# Anlık bildirim (web push) anahtarları: sunucuda bir kez üretilir, sunucudan dışarı çıkmaz (yalnız şifreli yedekte).
if ! grep -q '^VAPID_PRIVATE_KEY=' .env.secrets; then
  if docker run --rm -w /app/apps/api "artlift-app:$SHA" node -e \
    "const k=require('web-push').generateVAPIDKeys();console.log('VAPID_PUBLIC_KEY='+k.publicKey+'\nVAPID_PRIVATE_KEY='+k.privateKey)" > .vapid.tmp \
    && grep -q '^VAPID_PRIVATE_KEY=.' .vapid.tmp; then
    cat .vapid.tmp >> .env.secrets
    cat .env.secrets .env.runtime > .env
    set -a
    # shellcheck disable=SC1091
    . ./.env
    set +a
  else
    echo "UYARI: anlık bildirim anahtarları üretilemedi; anlık bildirim kapalı kalacak"
  fi
  rm -f .vapid.tmp
fi

echo "== Veritabanı"
docker compose up -d --wait postgres

# Yayın öncesi yedek (ilk kurulumda veritabanı boştur, atlanır). Yedek alınamazsa yayın yapılmaz.
YAYIN_YEDEGI=""
if [ "$(docker compose exec -T postgres psql -U artlift -d artlift -At -c "SELECT to_regclass('public._prisma_migrations') IS NOT NULL" 2>/dev/null || true)" = t ]; then
  echo "== Yayın öncesi yedek"
  YAYIN_YEDEGI="$("$YEDEK/yedek-al.sh" --tur yayin | tail -n 1)" || { echo "!! Yayın öncesi yedek alınamadı; yayın durduruldu (canlı sürüm değişmedi)"; exit 1; }
  echo "   $YAYIN_YEDEGI"
fi

# Önceki imaj saklanır: başarısızlıkta ona dönülür.
ONCEKI=""
if docker image inspect artlift-app:current >/dev/null 2>&1; then
  ONCEKI="$(docker image inspect -f '{{.Id}}' artlift-app:current)"
  docker tag artlift-app:current artlift-app:onceki
fi
docker tag "artlift-app:$SHA" artlift-app:current

geri_don() {
  echo "!! $1"
  docker compose ps || true
  docker compose logs --tail 60 api web || true
  if [ -z "$ONCEKI" ]; then
    echo "!! İlk kurulum: dönülecek önceki sürüm yok"
    exit 1
  fi
  echo "== Önceki sürüme dönülüyor"
  docker tag artlift-app:onceki artlift-app:current
  if [ -n "$YAYIN_YEDEGI" ]; then
    echo "== Veritabanı ve dosyalar yayın öncesi yedekten geri yükleniyor ($YAYIN_YEDEGI)"
    "$YEDEK/geri-yukle.sh" "$YAYIN_YEDEGI" --evet --sebep yayin || echo "!! Yayın öncesi yedeğe dönüş başarısız; elle müdahale gerekir"
  else
    docker compose up -d --remove-orphans
  fi
  exit 1
}

if ! docker compose run --rm --no-deps -T api sh -c \
  'node_modules/.bin/prisma migrate deploy && if [ -n "$SEED_OWNER_PHONE" ]; then node dist/seed.js; fi'; then
  geri_don "Veritabanı güncellemesi (migration) başarısız"
fi

echo "== Başlatma"
docker compose up -d --remove-orphans

check() { docker compose exec -T "$1" node -e "fetch('$2').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; }
ok=0
for _ in $(seq 1 45); do
  if check api http://localhost:4000/api/v1/health && check web http://localhost:3000/login; then ok=1; break; fi
  sleep 2
done
[ "$ok" = 1 ] || geri_don "Uygulama ayağa kalkmadı"

# "Önceki sürüme dön" (artlift-bakim) hangi sürüme dönüleceğini buradan bilir.
ESKI_SURUM="$(cat /opt/artlift/surum 2>/dev/null || true)"
if [ -n "$ESKI_SURUM" ] && [ "$ESKI_SURUM" != "$SHA" ]; then echo "$ESKI_SURUM" > /opt/artlift/surum.onceki; fi
echo "$SHA" > /opt/artlift/surum
chmod 644 /opt/artlift/surum /opt/artlift/surum.onceki 2>/dev/null || true

# Eski sürümleri temizle (son 3 kalır); imajlardan yalnız current, onceki ve bu sürüm kalır.
find releases -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | tail -n +4 | cut -d' ' -f2- | xargs -r rm -rf
docker images --format '{{.Repository}}:{{.Tag}}' artlift-app | grep -v -e ':current$' -e ':onceki$' -e ":$SHA\$" | xargs -r docker rmi -f >/dev/null 2>&1 || true
docker container prune -f >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true
# Derleme önbelleği yalnız hız içindir; 40 GB diskte birikmesin diye her yayında tamamen temizlenir.
docker builder prune -af >/dev/null 2>&1 || true
"$YEDEK/izle.sh" >/dev/null 2>&1 || true

# Disk raporu (yayın kaydında görünür; 18.12 %84 uyarısının kaynağını bulmak için).
echo "== Disk"
df -h / /opt/artlift 2>/dev/null | awk '!seen[$0]++' || true
docker system df 2>/dev/null || true
timeout 90 du -xh --max-depth=2 / 2>/dev/null | sort -h | tail -15 || true

docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "== Yayında: https://$DOMAIN ($SHA)"
