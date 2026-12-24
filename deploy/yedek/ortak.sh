#!/bin/bash
# Yedek betiklerinin ortak ayarları ve yardımcıları (Aşama 15). Doğrudan çalıştırılmaz; `. ortak.sh` ile okunur.
# Ayrıntı: docs/02-mimari.md "Aşama 15 — Canlıya geçiş" 15.1–15.3.
#
# Tüm yollar ortam değişkeniyle değiştirilebilir (yerel deneme: test-yerel.sh). Varsayılanlar canlı sunucu içindir.
# shellcheck disable=SC2034  # değişkenler bu dosyayı okuyan betiklerde kullanılır

ARTLIFT_DIR="${ARTLIFT_DIR:-/opt/artlift}"
YEDEK_DIZINI="${YEDEK_DIZINI:-$ARTLIFT_DIR/backups}"
DURUM_DIZINI="${DURUM_DIZINI:-$ARTLIFT_DIR/yedek-durum}"
ISTEK_DIZINI="${ISTEK_DIZINI:-$ARTLIFT_DIR/yedek-istek}"
BAKIM_DIZINI="${BAKIM_DIZINI:-$ARTLIFT_DIR/bakim}"
PAROLA_DOSYASI="${PAROLA_DOSYASI:-$ARTLIFT_DIR/.yedek-parolasi}"
YEDEK_KILIT="${YEDEK_KILIT:-/run/artlift-yedek.lock}"
# compose: PostgreSQL kapsayıcısı (canlı). yerel: PG* ortam değişkenleriyle doğrudan (yalnız deneme).
PG_MODU="${PG_MODU:-compose}"
PG_VERITABANI="${PG_VERITABANI:-artlift}"
PG_KULLANICI="${PG_KULLANICI:-artlift}"
# compose: api/web kapsayıcıları durdurulur/başlatılır. yok: hiçbir servise dokunulmaz (deneme).
SERVIS_MODU="${SERVIS_MODU:-compose}"
# Boşsa Docker biriminin yolu kullanılır.
DEPO_YOLU="${DEPO_YOLU:-}"
CADDY_YOLU="${CADDY_YOLU:-}"
SAKLAMA_GUN="${SAKLAMA_GUN:-14}"
EN_AZ_GECE="${EN_AZ_GECE:-7}"
# guvenlik-12 (24.12.2026 denetimi): her ayın İLK gece yedeği bu kadar ay saklanır. 0 = kapalı (varsayılan; bugünkü
# davranış: en çok SAKLAMA_GUN gün). Açmak proje sahibinin kararıdır (KVKK saklama süresi ve disk alanı değişir);
# ortam değişkeni ya da .env.runtime içindeki BACKUP_MONTHLY_KEEP_MONTHS ile verilir.
AYLIK_SAKLAMA_AY="${AYLIK_SAKLAMA_AY:-}"
# mimari-02 (24.12.2026 denetimi): dosyaların (fotoğraf, imza, belge) yedeklenme biçimi.
#   tam    = her yedekte bütün dosyalar (varsayılan; bugünkü davranış)
#   artimli = bir "taban" yedek bütün dosyaları taşır; sonraki yedekler yalnız tabandan sonra eklenen/değişen dosyaları
#             ve o anki tam dosya listesini taşır (veritabanı her yedekte tamdır). Geri dönüş taban + fark ile yapılır.
# Açmak proje sahibinin kararıdır: ortam değişkeni ya da .env.runtime içindeki BACKUP_FILES_MODE=artimli.
DOSYA_MODU="${DOSYA_MODU:-}"
# Taban en çok bu kadar gün kullanılır; sonra yeni taban (tam) alınır.
TABAN_GUN="${TABAN_GUN:-30}"
# Sunucu saati geri alınırsa dosya kaçmasın diye taban anından bu kadar saniye öncesi de farka girer.
TABAN_PAY_SN="${TABAN_PAY_SN:-60}"
DISK_ESIK="${DISK_ESIK:-80}"
KURU="${KURU:-}"

ADIM_RE='^artlift-[0-9]{8}-[0-9]{6}-(gece|yayin|acil|elle)$'

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2; }
hata() { log "HATA: $*"; exit 1; }
simdi() { date --iso-8601=seconds; }

# Kuru çalıştırmada komutu yazar, çalıştırmaz.
calistir() {
  if [ -n "$KURU" ]; then log "[kuru] $*"; else "$@"; fi
}

# .env.secrets (KEY=deger) veya .env.runtime (KEY='deger') dosyasından tek bir değer okur.
ayar() {
  local anahtar="$1" dosya deger
  for dosya in "$ARTLIFT_DIR/.env.runtime" "$ARTLIFT_DIR/.env.secrets"; do
    [ -f "$dosya" ] || continue
    deger=$(sed -n "s/^${anahtar}=//p" "$dosya" | tail -n 1)
    if [ -n "$deger" ]; then
      deger="${deger#\'}"
      deger="${deger%\'}"
      printf '%s' "$deger"
      return 0
    fi
  done
  printf '%s' "${!anahtar:-}"
}

compose() { docker compose --project-directory "$ARTLIFT_DIR" -f "$ARTLIFT_DIR/docker-compose.yml" "$@"; }

# PostgreSQL araçları (pg_dump, pg_restore, psql...) sunucuyla aynı sürümden çalışır.
pg() {
  local arac="$1"
  shift
  if [ "$PG_MODU" = compose ]; then
    compose exec -T postgres "$arac" -U "$PG_KULLANICI" "$@"
  else
    "$arac" "$@"
  fi
}

# psql: tek satırlık, ayraçsız sonuç
sql() {
  local db="$1"
  shift
  pg psql -X -v ON_ERROR_STOP=1 -At -d "$db" -c "$*"
}

# Tablo başına kesin satır sayıları ("tablo sayı" satırları, ada göre sıralı)
satir_sayilari() {
  sql "$1" "SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
}

veritabani_var_mi() {
  [ "$(sql postgres "SELECT count(*) FROM pg_database WHERE datname = '$1'")" = 1 ]
}

birim_yolu() {
  docker volume inspect -f '{{ .Mountpoint }}' "$1" 2>/dev/null || true
}

depo_yolu() {
  if [ -n "$DEPO_YOLU" ]; then printf '%s' "$DEPO_YOLU"; else birim_yolu artlift_storage; fi
}

caddy_yolu() {
  if [ -n "$CADDY_YOLU" ]; then printf '%s' "$CADDY_YOLU"; else birim_yolu artlift_caddy_data; fi
}

# Disk doluluğu (yüzde, yedek dizininin bulunduğu disk)
disk_yuzde() {
  df -P "$YEDEK_DIZINI" | awk 'NR == 2 { gsub("%", "", $5); print $5 }'
}

disk_bos_bayt() {
  df -P -B1 "$YEDEK_DIZINI" | awk 'NR == 2 { print $4 }'
}

# --- Şifreleme (gpg, simetrik AES-256). Anahtar halkası her çağrıda geçici dizinde (root'un halkasına dokunulmaz).
gpg_calis() {
  local ev
  ev=$(mktemp -d)
  local kod=0
  GNUPGHOME="$ev" gpg --batch --quiet --no-tty --pinentry-mode loopback "$@" || kod=$?
  rm -rf "$ev"
  return $kod
}

parola_izi() {
  sha256sum "$1" | cut -c1-16
}

# Arşivi açan parola dosyası (güncel veya eski parolalar). Parola değişse de eski yedekler açılabilsin.
parola_bul() {
  local iz="$1" f
  for f in "$PAROLA_DOSYASI" "$PAROLA_DOSYASI".eski-*; do
    [ -s "$f" ] || continue
    if [ -z "$iz" ] || [ "$(parola_izi "$f")" = "$iz" ]; then
      printf '%s' "$f"
      return 0
    fi
  done
  return 1
}

sifrele() { # stdin → $1
  gpg_calis --passphrase-file "$PAROLA_DOSYASI" --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 \
    --s2k-mode 3 --s2k-count 65011712 --compress-algo none --yes -o "$1"
}

# Arşivin içeriğini stdout'a açar (bütünlük denetimli: gpg değiştirilmiş veriyi reddeder).
coz() {
  local arsiv="$1" iz parola
  iz=$(jq -r '.parolaIzi // empty' "${arsiv%.tar.gpg}.json" 2>/dev/null || true)
  parola=$(parola_bul "$iz") || { log "Bu yedeği açacak parola sunucuda yok (parmak izi: ${iz:-?})"; return 1; }
  gpg_calis --passphrase-file "$parola" --decrypt "$arsiv"
}

# --- Durum dosyaları (API ve bakım sayfası okur)
json_yaz() { # $1 = hedef; stdin = JSON. Önce geçici dosya, sonra yeniden adlandırma (yarım dosya okunmaz).
  local hedef="$1" gecici
  gecici="$(dirname "$hedef")/.$(basename "$hedef").tmp"
  cat > "$gecici"
  chmod 644 "$gecici"
  mv -f "$gecici" "$hedef"
}

# Yedek listesini (yalnız özet; tablo sayıları hariç) yeniden yazar.
liste_yaz() {
  [ -n "$KURU" ] && return 0
  mkdir -p "$DURUM_DIZINI"
  local dosyalar=()
  local f
  for f in "$YEDEK_DIZINI"/artlift-*.json; do
    [ -f "$f" ] && [ -f "${f%.json}.tar.gpg" ] && dosyalar+=("$f")
  done
  local yedekler='[]'
  if [ ${#dosyalar[@]} -gt 0 ]; then
    yedekler=$(jq -s '[.[] | {ad, tur, olusturma, boyut, dogrulandi: (.dogrulandi // false), surum: (.surum // "")}] | sort_by(.olusturma) | reverse' "${dosyalar[@]}")
  fi
  jq -n --argjson y "$yedekler" --arg g "$(simdi)" --argjson disk "$(disk_yuzde)" --argjson bos "$(disk_bos_bayt)" \
    '{guncelleme: $g, disk: {yuzde: $disk, bosBayt: $bos}, yedekler: $y}' | json_yaz "$DURUM_DIZINI/yedekler.json"
}

# Son yedek denemesinin sonucu: $1 = basarili|basarisiz, $2 = hata kodu (isteğe bağlı)
son_yedek_yaz() {
  [ -n "$KURU" ] && return 0
  mkdir -p "$DURUM_DIZINI"
  local onceki='{}'
  [ -f "$DURUM_DIZINI/son-yedek.json" ] && onceki=$(cat "$DURUM_DIZINI/son-yedek.json")
  local z
  z=$(simdi)
  jq -n --argjson o "$onceki" --arg s "$1" --arg h "${2:-}" --arg z "$z" --argjson disk "$(disk_yuzde)" '
    $o + {sonDeneme: $z, sonDenemeBasarili: ($s == "basarili"), disk: $disk}
       + (if $s == "basarili" then {sonBasari: $z, sonHata: null} else {sonHata: (if $h == "" then "BILINMEYEN" else $h end)} end)
  ' | json_yaz "$DURUM_DIZINI/son-yedek.json"
}

# Dış nabız (Healthchecks.io biçimi): $1 = "" | start | fail
nabiz() {
  local url
  url=$(ayar BACKUP_PING_URL)
  [ -z "$url" ] && return 0
  [ -n "$KURU" ] && { log "[kuru] nabız ${1:-tamam}"; return 0; }
  curl -fsS -m 10 --retry 3 -o /dev/null "${url%/}${1:+/$1}" || log "Uyarı: nabız gönderilemedi"
}

# --- İkinci kopya (mimari-01, 24.12.2026 denetimi): yedeğin sunucu DIŞINDAKİ kopyası.
# Hedef `BACKUP_COPY_TARGET` (.env.runtime) ile verilir; boşsa hiçbir şey yapılmaz:
#   kullanici@sunucu:dizin/   → rsync + ssh (anahtar: $ARTLIFT_DIR/.yedek-kopya-anahtari, port: BACKUP_COPY_SSH_PORT)
#   /bagli/disk/dizin         → sunucuya bağlanmış dış disk/depolama dizini (dizin YOKSA kopyalanmaz: bağlantı düşmüşse
#                               yedek yanlışlıkla sunucunun kendi diskine yazılmasın)
# Sonuç `yedek-durum/dis-kopya.json`a yazılır (panel "Yedekler" sayfası ve API uyarısı okur). Hedef adresi dosyaya yazılmaz.
dis_kopya_hedefi() { ayar BACKUP_COPY_TARGET; }

# $1 = basarili|basarisiz|yok, $2 = yedek adı
dis_kopya_yaz() {
  [ -n "$KURU" ] && return 0
  mkdir -p "$DURUM_DIZINI"
  local onceki='{}' z
  [ -f "$DURUM_DIZINI/dis-kopya.json" ] && onceki=$(cat "$DURUM_DIZINI/dis-kopya.json" 2>/dev/null || echo '{}')
  jq -e . >/dev/null 2>&1 <<<"$onceki" || onceki='{}'
  z=$(simdi)
  jq -n --argjson o "$onceki" --arg s "$1" --arg ad "${2:-}" --arg z "$z" '
    if $s == "yok" then {tanimli: false, guncelleme: $z}
    else ($o | del(.guncelleme)) + {tanimli: true, guncelleme: $z}
       + (if $s == "basarili" then {sonDeneme: $z, sonDenemeBasarili: true, sonBasari: $z, sonAd: $ad}
          elif $s == "basarisiz" then {sonDeneme: $z, sonDenemeBasarili: false}
          else {} end)
    end' | json_yaz "$DURUM_DIZINI/dis-kopya.json"
}

# Hedefin tanımlı olup olmadığını durum dosyasına işler (saatlik izleme çağırır; kopya sonucuna dokunmaz).
dis_kopya_durum_guncelle() {
  if [ -n "$(dis_kopya_hedefi)" ]; then dis_kopya_yaz tanimli; else dis_kopya_yaz yok; fi
}

# $1 = yedek adı. Arşiv + sha256 + üst bilgi dosyasını hedefe kopyalar. Dönen: 0 = kopyalandı ya da hedef yok.
dis_kopya_gonder() {
  local ad="$1" hedef port anahtar
  hedef="$(dis_kopya_hedefi)"
  if [ -z "$hedef" ]; then
    dis_kopya_yaz yok
    return 0
  fi
  local dosyalar=("$YEDEK_DIZINI/$ad.tar.gpg" "$YEDEK_DIZINI/$ad.tar.gpg.sha256" "$YEDEK_DIZINI/$ad.json")
  # mimari-02: fark yedeği tabanı olmadan işe yaramaz; taban da hedefte olsun (zaten oradaysa yeniden gönderilmez).
  local taban
  taban="$(meta_alan "$ad" dosyaTabani)"
  if [[ "$taban" =~ $ADIM_RE ]] && [ -f "$YEDEK_DIZINI/$taban.tar.gpg" ]; then
    dosyalar+=("$YEDEK_DIZINI/$taban.tar.gpg" "$YEDEK_DIZINI/$taban.tar.gpg.sha256" "$YEDEK_DIZINI/$taban.json")
  fi
  if [ -n "$KURU" ]; then
    log "[kuru] ikinci kopya gönderilirdi: $ad"
    return 0
  fi
  log "İkinci kopya gönderiliyor: $ad"
  local kod=0
  if [ "${hedef#/}" != "$hedef" ]; then
    if [ -d "$hedef" ]; then
      cp -u "${dosyalar[@]}" "$hedef/" && (cd "$hedef" && sha256sum --status -c "$ad.tar.gpg.sha256") || kod=1
    else
      log "Uyarı: ikinci kopya dizini yok (dış disk bağlı değil?)"
      kod=1
    fi
  else
    anahtar="$ARTLIFT_DIR/.yedek-kopya-anahtari"
    port="$(ayar BACKUP_COPY_SSH_PORT)"
    rsync -a --partial --timeout=300 \
      -e "ssh -p ${port:-22} -i $anahtar -o BatchMode=yes -o ConnectTimeout=30 -o StrictHostKeyChecking=accept-new" \
      "${dosyalar[@]}" "$hedef" || kod=1
  fi
  if [ "$kod" = 0 ]; then
    dis_kopya_yaz basarili "$ad"
    log "İkinci kopya tamam: $ad"
  else
    dis_kopya_yaz basarisiz "$ad"
    log "Uyarı: ikinci kopya gönderilemedi (yedek sunucuda duruyor)"
  fi
  return "$kod"
}

# Kilit: yedek, geri dönüş ve yayın aynı anda çalışmaz. KILIT_ALINDI=1 ise çağıran zaten tutuyor.
kilitle() {
  [ -n "${KILIT_ALINDI:-}" ] && return 0
  exec 9>"$YEDEK_KILIT"
  flock -w "${1:-3600}" 9 || hata "Başka bir yedek/geri dönüş işlemi sürüyor (kilit alınamadı)"
  export KILIT_ALINDI=1
}

# Çalışan uygulamanın sağlık kontrolü (API + web), en çok $1 saniye.
saglikli_mi() {
  [ "$SERVIS_MODU" = yok ] && return 0
  local sure="${1:-90}" i
  for ((i = 0; i < sure; i += 3)); do
    if compose exec -T api node -e "fetch('http://localhost:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null &&
      compose exec -T web node -e "fetch('http://localhost:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# --- Artımlı dosya yedeği yardımcıları (mimari-02)
dosya_modu() {
  local m="${DOSYA_MODU:-$(ayar BACKUP_FILES_MODE)}"
  [ "$m" = artimli ] && printf artimli || printf tam
}

# Üst bilgiden (.json) tek alan; dosya yok/boş/bozuksa boş döner.
meta_alan() { jq -r --arg k "$2" '.[$k] // empty' "$YEDEK_DIZINI/$1.json" 2>/dev/null || true; }

# Kullanılabilir taban: dosyaları TAM, doğrulanmış, arşivi yerinde ve TABAN_GUN günden yeni en son yedek. Yoksa boş.
taban_bul() {
  local f ad
  for f in $(find "$YEDEK_DIZINI" -maxdepth 1 -name 'artlift-*.json' 2>/dev/null | sort -r); do
    ad="$(basename "$f" .json)"
    [[ "$ad" =~ $ADIM_RE ]] || continue
    [ -f "$YEDEK_DIZINI/$ad.tar.gpg" ] || continue
    [ "$(meta_alan "$ad" dosyaTuru)" = tam ] || continue
    [ "$(meta_alan "$ad" dogrulandi)" = true ] || continue
    [[ "$(meta_alan "$ad" dosyaAni)" =~ ^[0-9]+$ ]] || continue
    [ "$(yedek_yasi_gun "$ad")" -le "$TABAN_GUN" ] || continue
    printf '%s' "$ad"
    return 0
  done
  return 0
}

# Bu yedek, duran başka bir yedeğin tabanı mı (öyleyse silinemez: fark yedekleri onsuz geri yüklenemez).
taban_kullanimda() {
  local ad="$1" f
  for f in "$YEDEK_DIZINI"/artlift-*.json; do
    [ -s "$f" ] && [ -f "${f%.json}.tar.gpg" ] || continue
    [ "$(jq -r '.dosyaTabani // empty' "$f" 2>/dev/null || true)" = "$ad" ] && return 0
  done
  return 1
}

# Yedeği (arşiv + yan dosyalar) siler. Başka bir yedeğin tabanıysa silmez.
yedek_sil() {
  local ad="$1"
  if taban_kullanimda "$ad"; then
    log "Silinmedi (başka yedeklerin dosya tabanı): $ad"
    return 0
  fi
  log "Siliniyor: $ad"
  calistir rm -f "$YEDEK_DIZINI/$ad.tar.gpg" "$YEDEK_DIZINI/$ad.tar.gpg.sha256" "$YEDEK_DIZINI/$ad.json"
}

# Türüne göre yedek adları, eskiden yeniye (ad zaman damgası içerir).
yedek_adlari() {
  local tur="$1" f
  for f in "$YEDEK_DIZINI"/artlift-*-"$tur".tar.gpg; do
    [ -f "$f" ] && basename "$f" .tar.gpg
  done | sort
}

yedek_yasi_gun() { # addaki tarihten bugüne gün
  local d="${1#artlift-}"
  d="${d%%-*}"
  echo $((($(date +%s) - $(date -d "$d" +%s)) / 86400))
}

# Saklama: gece yedekleri SAKLAMA_GUN gün (son EN_AZ_GECE her zaman kalır); yayın/acil/elle türlerinin son 3'ü
# (en çok SAKLAMA_GUN gün). Eski biçimdeki (Aşama 15 öncesi) .gz yedekler 14 günden sonra silinir.
saklama_temizle() {
  local adlar=() i n ad tur aylik ay onceki_ay=""
  aylik="${AYLIK_SAKLAMA_AY:-$(ayar BACKUP_MONTHLY_KEEP_MONTHS)}"
  [[ "$aylik" =~ ^[0-9]{1,2}$ ]] || aylik=0
  mapfile -t adlar < <(yedek_adlari gece)
  n=${#adlar[@]}
  for ((i = 0; i < n - EN_AZ_GECE; i++)); do
    ad="${adlar[$i]}"
    # Ayın ilk gece yedeği (adlar eskiden yeniye sıralı): aylık saklama açıksa AYLIK_SAKLAMA_AY ay boyunca silinmez.
    ay="${ad:8:6}"
    if [ "$aylik" -gt 0 ] && [ "$ay" != "$onceki_ay" ] && [ "$(yedek_yasi_gun "$ad")" -le $((aylik * 31)) ]; then
      onceki_ay="$ay"
      continue
    fi
    onceki_ay="$ay"
    [ "$(yedek_yasi_gun "$ad")" -gt "$SAKLAMA_GUN" ] && yedek_sil "$ad"
  done
  for tur in yayin acil elle; do
    mapfile -t adlar < <(yedek_adlari "$tur")
    n=${#adlar[@]}
    for ((i = 0; i < n; i++)); do
      ad="${adlar[$i]}"
      if [ $((n - i)) -gt 3 ] || [ "$(yedek_yasi_gun "$ad")" -gt "$SAKLAMA_GUN" ]; then yedek_sil "$ad"; fi
    done
  done
  calistir find "$YEDEK_DIZINI" -maxdepth 1 \( -name 'veritabani-*.sql.gz' -o -name 'dosyalar-*.tar.gz' \) -mtime +14 -delete
  # Yarıda kalmış çalışma dizinleri (elektrik kesintisi vb.)
  calistir find "$YEDEK_DIZINI" -maxdepth 1 \( -name '.calisma-*' -o -name '*.tar.gpg.tmp' \) -mmin +360 -exec rm -rf {} +
  return 0
}

# Disk dolarken: önce Docker artıkları, sonra en eski yedekler (son EN_AZ_GECE gece yedeği hiçbir koşulda silinmez).
# $1 = istenen boş bayt (boşsa doluluk DISK_ESIK'in altına inene kadar).
disk_temizle() {
  local istenen="${1:-}"
  yeterli() {
    if [ -n "$istenen" ]; then [ "$(disk_bos_bayt)" -ge "$istenen" ]; else [ "$(disk_yuzde)" -lt "$DISK_ESIK" ]; fi
  }
  yeterli && return 0
  log "Disk temizliği (doluluk %$(disk_yuzde))"
  if [ "$SERVIS_MODU" = compose ]; then
    calistir docker image prune -f >/dev/null 2>&1 || true
    calistir docker builder prune -f >/dev/null 2>&1 || true
  fi
  yeterli && return 0
  local adlar=() ad tur i n
  for tur in yayin acil elle; do
    mapfile -t adlar < <(yedek_adlari "$tur")
    n=${#adlar[@]}
    for ((i = 0; i < n - 1; i++)); do
      yedek_sil "${adlar[$i]}"
      yeterli && return 0
    done
  done
  mapfile -t adlar < <(yedek_adlari gece)
  n=${#adlar[@]}
  for ((i = 0; i < n - EN_AZ_GECE; i++)); do
    yedek_sil "${adlar[$i]}"
    yeterli && return 0
  done
  log "Uyarı: temizlikten sonra da disk dolu (%$(disk_yuzde))"
  return 0
}
