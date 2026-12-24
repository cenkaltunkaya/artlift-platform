#!/bin/bash
# Bir sürümü yayına alır: derle, yayın öncesi yedek, veritabanını güncelle, yeniden başlat, kontrol et.
# Migration veya sağlık kontrolü başarısızsa önceki sürüme ve yayın öncesi yedeğe döner (Aşama 15, mimari 15.5).
set -euo pipefail
SHA="${1:?sürüm}"
REL="/opt/artlift/releases/$SHA"
YEDEK=/opt/artlift/bin/yedek
cd /opt/artlift
# Önceki ayar dosyaları saklanır: yayın, hiçbir kapsayıcı değişmeden önce durursa (ör. uygulama rolü denetimi) geri konur.
for f in docker-compose.yml Caddyfile; do if [ -f "$f" ]; then cp -p "$f" "$f.onceki"; fi; done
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

# Güvenlik incelemesi madde 12 (docs/02-mimari.md §11): çalışan API yalnız artlift_app rolüyle bağlanır; ana şifre
# yalnız tek seferlik `migrate` kapsayıcısında. Önce rol hazırlanır (yoksa oluşturulur, süper kullanıcı/RLS aşma
# yetkisi kapatılır, şifresi .env'deki APP_DB_PASSWORD'e eşitlenir) ve YENİ bağlantı denenir. Deneme başarısızsa
# yayın burada durur: hiçbir kapsayıcı değişmemiştir, eski ayar dosyaları geri konur, canlı sürüm aynen çalışır.
ayarlari_geri_koy() {
  for f in docker-compose.yml Caddyfile; do if [ -f "$f.onceki" ]; then cp -p "$f.onceki" "$f"; fi; done
}
uygulama_rolu_hazirla() {
  docker compose exec -T -e PW="$APP_DB_PASSWORD" postgres sh -c \
    'psql -v ON_ERROR_STOP=1 -q -U artlift -d artlift -v pw="$PW"' <<'SQL'
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'artlift_app') AS yeni \gset
\if :yeni
  \echo '   artlift_app rolü yoktu; oluşturuluyor'
  CREATE ROLE artlift_app LOGIN;
  GRANT USAGE ON SCHEMA public TO artlift_app;
  GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO artlift_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO artlift_app;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO artlift_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO artlift_app;
\endif
ALTER ROLE artlift_app WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'pw';
GRANT CONNECT ON DATABASE artlift TO artlift_app;
SQL
}
uygulama_rolu_dene() { # API'nin kullanacağı adresle (TCP + şifre) bağlanır; rol RLS'i aşamıyorsa "f" yazar.
  docker compose exec -T -e PGPASSWORD="$APP_DB_PASSWORD" postgres psql -h 127.0.0.1 -U artlift_app -d artlift -At -c \
    "SELECT r.rolsuper OR r.rolbypassrls OR EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND pg_has_role(current_user, c.relowner, 'USAGE')) FROM pg_roles r WHERE r.rolname = current_user"
}
echo "== Uygulama veritabanı rolü"
if ! uygulama_rolu_hazirla || [ "$(uygulama_rolu_dene 2>&1 | tail -n 1)" != f ]; then
  echo "!! artlift_app rolü hazırlanamadı ya da bağlantı denemesi başarısız; yayın durduruldu (canlı sürüm değişmedi)"
  uygulama_rolu_dene || true
  ayarlari_geri_koy
  exit 1
fi
echo "   artlift_app bağlantısı denendi: süper kullanıcı değil, satır kilidine (RLS) tabi"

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

# Migration ve ilk kurulum: ana (tablo sahibi) şifre yalnız bu tek seferlik kapsayıcıda; iş bitince silinir.
if ! docker compose run --rm --no-deps -T migrate sh -c \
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

# Denetim 24.12.2026 (test-04): site dış adresinden de çalışıyor mu? Şimdilik YALNIZ UYARI: düşerse yayın geri alınmaz
# (geri dönüş veritabanını da yayın öncesi yedeğe çevirir; bunu otomatik yapıp yapmamak sahibin kararı), yayın kaydına
# "!!" satırı düşer.
if command -v curl >/dev/null 2>&1 && [ -f "$REL/deploy/duman-testi.sh" ]; then
  if ! bash "$REL/deploy/duman-testi.sh" "https://$DOMAIN"; then
    echo "!! UYARI: yayın sonrası deneme düştü (yukarıdaki DÜŞTÜ satırları). Site dışarıdan açılmıyor olabilir; elle bakın."
  fi
fi

docker compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "== Yayında: https://$DOMAIN ($SHA)"
