#!/bin/bash
# shellcheck disable=SC2015,SC2010,SC2337,SC2012,SC1091  # deneme betiği: "koşul && geçti || olmadı" kısaltması bilerek
# Yedek betiklerinin yerel denemesi (Aşama 15). Docker gerekmez; yerel PostgreSQL ile çalışır:
#   sudo service postgresql start && deploy/yedek/test-yerel.sh
# Bağlantı: PGHOST/PGUSER/PGPASSWORD (varsayılan localhost / artlift / artlift; rol süper kullanıcı olmalı).
# Kaynak şema: KAYNAK_DB (varsayılan artlift, geliştirme veritabanı) yalnız okunur; denemeler geçici veritabanlarında.
#
# Denenenler: yedek → başka veritabanına geri yükleme → tüm tabloların satır sayıları aynı; yanlış parola ve bozuk
# arşiv reddedilir; yerinde geri dönüş (acil yedekle) veriyi ve dosyaları yedeğin anına döndürür; anahtar farkı
# durdurur; panel isteği imzası/süresi/tekrarı; saklama kuralı; kuru çalıştırma hiçbir şey yazmaz.
set -Eeuo pipefail
REPO_YEDEK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PGHOST="${PGHOST:-localhost}" PGUSER="${PGUSER:-artlift}" PGPASSWORD="${PGPASSWORD:-artlift}"
KAYNAK_DB="${KAYNAK_DB:-artlift}"

T="$(mktemp -d /tmp/artlift-yedek-test-XXXXXX)"
export ARTLIFT_DIR="$T" DEPO_YOLU="$T/depo" CADDY_YOLU="$T/caddy" YEDEK_KILIT="$T/kilit" PG_MODU=yerel SERVIS_MODU=yok
export PG_VERITABANI=artlift_yt PG_KULLANICI="$PGUSER"
DBLER=(artlift_yt artlift_yt_kopya artlift_yt_geri artlift_deneme)

gecen=0
kalan=0
ok() { gecen=$((gecen + 1)); printf '  \033[32mGEÇTİ\033[0m %s\n' "$*"; }
olmadi() { kalan=$((kalan + 1)); printf '  \033[31mOLMADI\033[0m %s\n' "$*"; }
q() { psql -X -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
sayim() {
  q "$1" "SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
}
dosya_ozeti() { (cd "$1" && find . -path ./.geri-eski -prune -o -path ./.geri-yeni -prune -o -type f -print0 | sort -z | xargs -0 -r sha256sum); }
temizle() {
  for db in "${DBLER[@]}"; do q postgres "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true; done
  for db in $(q postgres "SELECT datname FROM pg_database WHERE datname LIKE 'artlift_yt_eski_%' OR datname LIKE 'artlift_yt_geri%'" 2>/dev/null); do
    q postgres "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1 || true
  done
  rm -rf "$T"
}
trap temizle EXIT

echo "== Hazırlık ($T)"
temizle >/dev/null 2>&1 || true
mkdir -p "$T" "$DEPO_YOLU/2026/12" "$CADDY_YOLU/certificates"
umask 077
head -c 48 /dev/urandom | base64 > "$T/.yedek-parolasi"
{
  echo "POSTGRES_PASSWORD=deneme"
  echo "ENCRYPTION_KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo "BACKUP_REQUEST_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
} > "$T/.env.secrets"
echo "DOMAIN='deneme.local'" > "$T/.env.runtime"
echo "abc1234" > "$T/surum"
head -c 300000 /dev/urandom > "$DEPO_YOLU/2026/12/foto.jpg"
echo "imza" > "$DEPO_YOLU/2026/12/imza.png"
echo "sertifika" > "$CADDY_YOLU/certificates/x.crt"
umask 022

q postgres "CREATE DATABASE artlift_yt OWNER $PGUSER" >/dev/null
if q postgres "SELECT 1 FROM pg_database WHERE datname = '$KAYNAK_DB'" | grep -q 1; then
  pg_dump -Fc -d "$KAYNAK_DB" | pg_restore -d artlift_yt --exit-on-error
fi
q artlift_yt "CREATE TABLE yedek_deneme (id serial PRIMARY KEY, metin text, tutar numeric(18,2)); INSERT INTO yedek_deneme (metin, tutar) SELECT 'satır ' || g, g * 1.25 FROM generate_series(1, 2500) g;" >/dev/null
echo "   kaynak: $(sayim artlift_yt | wc -l) tablo, $(sayim artlift_yt | awk '{s+=$2} END {print s}') satır"

echo "== Kuru çalıştırma hiçbir şey yazmaz"
"$REPO_YEDEK/yedek-al.sh" --dry-run 2>/dev/null
if [ -z "$(find "$T/backups" -type f 2>/dev/null)" ]; then ok "yedek-al --dry-run"; else olmadi "yedek-al --dry-run dosya yazdı"; fi

echo "== Yedek al"
AD="$("$REPO_YEDEK/yedek-al.sh" --tur gece 2>"$T/yedek.log")" || { cat "$T/yedek.log"; olmadi "yedek alınamadı"; exit 1; }
[[ "$AD" =~ ^artlift-[0-9]{8}-[0-9]{6}-gece$ ]] && ok "yedek adı: $AD" || olmadi "yedek adı: $AD"
[ "$(jq -r .dogrulandi "$T/backups/$AD.json")" = true ] && ok "doğrulandı işareti" || olmadi "doğrulanmadı"
(cd "$T/backups" && sha256sum --status -c "$AD.tar.gpg.sha256") && ok "sha256 dosyası" || olmadi "sha256"
[ "$(stat -c %a "$T/backups/$AD.tar.gpg")" = 600 ] && ok "arşiv izni 600" || olmadi "arşiv izni"
jq -e --arg a "$AD" '.yedekler[0].ad == $a and .yedekler[0].dogrulandi == true' "$T/yedek-durum/yedekler.json" >/dev/null && ok "yedekler.json listesi" || olmadi "yedekler.json"
jq -e '.sonDenemeBasarili == true and .sonBasari != null' "$T/yedek-durum/son-yedek.json" >/dev/null && ok "son-yedek.json" || olmadi "son-yedek.json"
if grep -a -q "satır 1234" "$T/backups/$AD.tar.gpg" || grep -a -q "ENCRYPTION_KEY" "$T/backups/$AD.tar.gpg"; then olmadi "arşivde düz metin görünüyor"; else ok "arşiv şifreli (düz metin yok)"; fi

echo "== Başka veritabanına geri yükle → satır sayıları aynı"
q postgres "CREATE DATABASE artlift_yt_kopya OWNER $PGUSER" >/dev/null
export GNUPGHOME="$T/gnupg"
mkdir -p "$GNUPGHOME" && chmod 700 "$GNUPGHOME"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$T/.yedek-parolasi" -d "$T/backups/$AD.tar.gpg" |
  tar -xOf - veritabani.dump | { pg_restore -d artlift_yt_kopya --exit-on-error --single-transaction && cat > /dev/null; }
if diff <(sayim artlift_yt) <(sayim artlift_yt_kopya) >/dev/null; then ok "tüm tablolarda satır sayısı aynı ($(sayim artlift_yt_kopya | wc -l) tablo)"; else olmadi "satır sayıları farklı"; fi
[ "$(q artlift_yt_kopya "SELECT sum(tutar) FROM yedek_deneme")" = "$(q artlift_yt "SELECT sum(tutar) FROM yedek_deneme")" ] && ok "tutar toplamı aynı" || olmadi "tutar toplamı"
mkdir -p "$T/acilan"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$T/.yedek-parolasi" -d "$T/backups/$AD.tar.gpg" | tar -xf - -C "$T/acilan"
diff <(dosya_ozeti "$DEPO_YOLU") <(dosya_ozeti "$T/acilan/dosyalar") >/dev/null && ok "dosyalar birebir" || olmadi "dosyalar farklı"
cmp -s "$T/acilan/ayarlar/.env.secrets" "$T/.env.secrets" && ok ".env.secrets arşivde" || olmadi ".env.secrets yok"
rm -rf "$T/acilan"
"$REPO_YEDEK/yedek-dogrula.sh" "$AD" --tam --hedef-db artlift_deneme 2>"$T/tam.log" && ok "yedek-dogrula --tam (manifest sayıları)" || { cat "$T/tam.log"; olmadi "yedek-dogrula --tam"; }
# guvenlik-11: tam denemenin sonucu durum dosyasına yazılır, dosyalardan örnek açılır.
jq -e --arg a "$AD" '.basarili == true and .ad == $a and .dosyaOrnek > 0' "$T/yedek-durum/son-deneme.json" >/dev/null && ok "son-deneme.json: başarılı, dosya örnekleri açıldı" || olmadi "son-deneme.json (başarılı)"
q postgres "SELECT 1 FROM pg_database WHERE datname = 'artlift_deneme'" | grep -q 1 && olmadi "deneme veritabanı silinmedi" || ok "deneme veritabanı silindi"

echo "== Yanlış parola ve bozuk arşiv reddedilir"
cp "$T/.yedek-parolasi" "$T/parola.dogru"
head -c 48 /dev/urandom | base64 > "$T/.yedek-parolasi"
jq '.parolaIzi = null' "$T/backups/$AD.json" > "$T/m" && cp "$T/backups/$AD.json" "$T/m.dogru" && cp "$T/m" "$T/backups/$AD.json"
"$REPO_YEDEK/yedek-dogrula.sh" "$AD" 2>/dev/null && olmadi "yanlış parolayla açıldı" || ok "yanlış parolayla açılmıyor"
"$REPO_YEDEK/yedek-dogrula.sh" "$AD" --tam --hedef-db artlift_deneme 2>/dev/null && olmadi "yanlış parolayla tam deneme geçti" || ok "yanlış parolayla tam deneme başarısız"
jq -e '.basarili == false' "$T/yedek-durum/son-deneme.json" >/dev/null && ok "son-deneme.json: başarısız deneme kayda geçti" || olmadi "son-deneme.json (başarısız)"
cp "$T/parola.dogru" "$T/.yedek-parolasi" && cp "$T/m.dogru" "$T/backups/$AD.json"
BOZUK="artlift-20000101-000000-elle"
cp "$T/backups/$AD.tar.gpg" "$T/backups/$BOZUK.tar.gpg"
printf '\x00\x01\x02' | dd of="$T/backups/$BOZUK.tar.gpg" bs=1 seek=5000 conv=notrunc 2>/dev/null
(cd "$T/backups" && sha256sum "$BOZUK.tar.gpg" > "$BOZUK.tar.gpg.sha256")
jq --arg a "$BOZUK" '.ad = $a | .dogrulandi = false' "$T/backups/$AD.json" > "$T/backups/$BOZUK.json"
"$REPO_YEDEK/yedek-dogrula.sh" "$BOZUK" 2>/dev/null && olmadi "bozuk arşiv doğrulandı" || ok "bozuk arşiv (sha256 tutsa da) reddedildi"
"$REPO_YEDEK/geri-yukle.sh" "$BOZUK" --evet 2>/dev/null && olmadi "doğrulanmamış yedeğe dönüldü" || ok "doğrulanmamış yedeğe dönülmüyor"
rm -f "$T/backups/$BOZUK".*

echo "== Yerinde geri dönüş (acil yedekle)"
ONCE_SAYIM="$(sayim artlift_yt)"
ONCE_DOSYA="$(dosya_ozeti "$DEPO_YOLU")"
q artlift_yt "DELETE FROM yedek_deneme WHERE id <= 100; INSERT INTO yedek_deneme (metin) VALUES ('yedekten sonra');" >/dev/null
rm -f "$DEPO_YOLU/2026/12/imza.png"
echo "sonradan" > "$DEPO_YOLU/sonradan.txt"
SONRA_SAYIM="$(sayim artlift_yt)"
"$REPO_YEDEK/geri-yukle.sh" "$AD" --dry-run 2>/dev/null && [ "$(sayim artlift_yt)" = "$SONRA_SAYIM" ] && ok "geri-yukle --dry-run dokunmuyor" || olmadi "geri-yukle --dry-run"
"$REPO_YEDEK/geri-yukle.sh" "$AD" 2>/dev/null && olmadi "--evet olmadan çalıştı" || ok "--evet olmadan çalışmıyor"
if "$REPO_YEDEK/geri-yukle.sh" "$AD" --evet --sebep elle 2>"$T/geri.log"; then ok "geri-yukle tamamlandı"; else cat "$T/geri.log"; olmadi "geri-yukle"; fi
[ "$(sayim artlift_yt)" = "$ONCE_SAYIM" ] && ok "veritabanı yedeğin anında (satır sayıları)" || olmadi "veritabanı geri dönmedi"
[ "$(dosya_ozeti "$DEPO_YOLU")" = "$ONCE_DOSYA" ] && ok "dosyalar yedeğin anında" || olmadi "dosyalar geri dönmedi"
[ ! -e "$DEPO_YOLU/.geri-eski" ] && [ ! -e "$DEPO_YOLU/.geri-yeni" ] && ok "geçici dosya dizinleri silindi" || olmadi "geçici dizin kaldı"
[ -z "$(q postgres "SELECT datname FROM pg_database WHERE datname LIKE 'artlift_yt_eski_%'")" ] && ok "eski veritabanı silindi" || olmadi "eski veritabanı kaldı"
ACIL="$(ls "$T/backups" | grep -E 'acil\.tar\.gpg$' | head -n 1 || true)"
[ -n "$ACIL" ] && [ "$(jq -r .dogrulandi "$T/backups/${ACIL%.tar.gpg}.json")" = true ] && ok "acil yedek alındı ve doğrulandı ($ACIL)" || olmadi "acil yedek yok"
SONUC="$(ls -t "$T/yedek-durum/sonuclar/"*.json | head -n 1)"
jq -e '.sonuc == "BASARILI" and .geriAlindi == false and (.acilYedek | test("acil$"))' "$SONUC" >/dev/null && ok "sonuç dosyası" || olmadi "sonuç dosyası: $(cat "$SONUC")"
[ ! -e "$T/bakim/AKTIF" ] && jq -e '.durum == "BASARILI" and .yuzde == 100' "$T/bakim/durum.json" >/dev/null && ok "bakım sayfası kapandı, ilerleme 100" || olmadi "bakım durumu"
jq -e 'keys == ["adim", "durum", "guncelleme", "yuzde"]' "$T/bakim/durum.json" >/dev/null && ok "bakım durumunda yedek/kişi bilgisi yok" || olmadi "bakım durumunda gereksiz bilgi: $(cat "$T/bakim/durum.json")"
# Acil yedeğe dönüş: yedekten sonraki hâl (silinen satırlar, yeni dosya) geri gelir.
"$REPO_YEDEK/geri-yukle.sh" "${ACIL%.tar.gpg}" --evet --acil-yedek-yok 2>/dev/null &&
  [ "$(sayim artlift_yt)" = "$SONRA_SAYIM" ] && [ -f "$DEPO_YOLU/sonradan.txt" ] && ok "acil yedeğe dönüş (yanlışlıkla dönüşün geri alınması)" || olmadi "acil yedeğe dönüş"

echo "== Anahtar farkı dönüşü durdurur"
cp "$T/.env.secrets" "$T/secrets.dogru"
sed -i "s/^ENCRYPTION_KEY=.*/ENCRYPTION_KEY=baska-anahtar/" "$T/.env.secrets"
SIMDI_SAYIM="$(sayim artlift_yt)"
"$REPO_YEDEK/geri-yukle.sh" "$AD" --evet --acil-yedek-yok 2>/dev/null && olmadi "farklı anahtarla döndü" || ok "farklı anahtar: dönüş durdu"
[ "$(sayim artlift_yt)" = "$SIMDI_SAYIM" ] && ok "veri değişmedi" || olmadi "veri değişti"
jq -e '.sonuc == "BASARISIZ" and .hata == "ANAHTAR_FARKLI" and .geriAlindi == true' "$(ls -t "$T/yedek-durum/sonuclar/"*.json | head -n 1)" >/dev/null && ok "sonuç: ANAHTAR_FARKLI" || olmadi "sonuç kodu"
cp "$T/secrets.dogru" "$T/.env.secrets"

echo "== Panel isteği (imza, süre, tekrar)"
SECRET="$(sed -n 's/^BACKUP_REQUEST_SECRET=//p' "$T/.env.secrets")"
istek() { # $1 id, $2 yedek, $3 bitiş, $4 anahtar
  local o b sig
  o="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
  b="$3"
  sig="$(printf '%s' "v1|$1|$2|artlift|0192f000-0000-7000-8000-000000000001|$o|$b" | K="$4" python3 -I -c 'import hashlib, hmac, os, sys; print(hmac.new(os.environ["K"].encode(), sys.stdin.buffer.read(), hashlib.sha256).hexdigest())')"
  jq -n --arg id "$1" --arg ad "$2" --arg o "$o" --arg b "$b" --arg s "$sig" \
    '{v: 1, id: $id, backup: $ad, tenant: "artlift", userId: "0192f000-0000-7000-8000-000000000001", createdAt: $o, expiresAt: $b, sig: $s}' > "$T/yedek-istek/$1.json"
}
mkdir -p "$T/yedek-istek"
ILERI="$(date -u -d '+15 min' +%Y-%m-%dT%H:%M:%S.000Z)"
GERI="$(date -u -d '-1 min' +%Y-%m-%dT%H:%M:%S.000Z)"
I1=11111111-1111-4111-8111-111111111111
I2=22222222-2222-4222-8222-222222222222
I3=33333333-3333-4333-8333-333333333333
I4=44444444-4444-4444-8444-444444444444
istek "$I1" "$AD" "$ILERI" "yanlis-anahtar"
istek "$I2" "$AD" "$GERI" "$SECRET"
istek "$I3" "artlift-19990101-000000-gece" "$ILERI" "$SECRET"
"$REPO_YEDEK/istek-isle.sh" 2>/dev/null
sonuc() { jq -r '"\(.sonuc)/\(.hata)"' "$T/yedek-durum/sonuclar/$1.json"; }
[ "$(sonuc $I1)" = REDDEDILDI/IMZA_GECERSIZ ] && ok "yanlış imza reddedildi" || olmadi "imza: $(sonuc $I1)"
[ "$(sonuc $I2)" = REDDEDILDI/SURESI_DOLMUS ] && ok "süresi dolmuş istek reddedildi" || olmadi "süre: $(sonuc $I2)"
[ "$(sonuc $I3)" = REDDEDILDI/YEDEK_YOK ] && ok "olmayan yedek reddedildi" || olmadi "yedek yok: $(sonuc $I3)"
q artlift_yt "INSERT INTO yedek_deneme (metin) VALUES ('panel öncesi')" >/dev/null
istek "$I4" "$AD" "$ILERI" "$SECRET"
"$REPO_YEDEK/istek-isle.sh" 2>/dev/null
[ "$(sonuc $I4)" = BASARILI/null ] && ok "geçerli panel isteği işlendi" || olmadi "geçerli istek: $(sonuc $I4)"
[ "$(sayim artlift_yt)" = "$ONCE_SAYIM" ] && ok "panel isteğiyle veri yedeğin anında" || olmadi "panel dönüşü veri"
jq -e '.tenant == "artlift" and .kullanici != null' "$T/yedek-durum/sonuclar/$I4.json" >/dev/null && ok "sonuçta firma ve isteyen" || olmadi "sonuç alanları"
cp "$T/yedek-durum/istekler/$I4.json" "$T/yedek-istek/$I4.json"
"$REPO_YEDEK/istek-isle.sh" 2>/dev/null
[ "$(sonuc $I4)" = REDDEDILDI/TEKRAR ] && ok "aynı istek ikinci kez işlenmez" || olmadi "tekrar: $(sonuc $I4)"
[ -z "$(ls "$T/yedek-istek")" ] && ok "istek dizini boşaldı" || olmadi "istek dizininde dosya kaldı"

echo "== Panelden yedek isteği (guvenlik-24)"
I5=55555555-5555-4555-8555-555555555555
I6=66666666-6666-4666-8666-666666666666
SIMDI_SAYIM="$(sayim artlift_yt)"
istek "$I5" yeni-yedek "$ILERI" "yanlis-anahtar"
istek "$I6" yeni-yedek "$ILERI" "$SECRET"
"$REPO_YEDEK/istek-isle.sh" 2>/dev/null
[ ! -e "$T/yedek-durum/on-yedek/$I5.json" ] && [ ! -e "$T/yedek-durum/sonuclar/$I5.json" ] && ok "yanlış imzalı yedek isteği yok sayıldı" || olmadi "yanlış imzalı yedek isteği işlendi"
AD6="$(jq -r .ad "$T/yedek-durum/on-yedek/$I6.json")"
jq -e '.durum == "BASARILI"' "$T/yedek-durum/on-yedek/$I6.json" >/dev/null && [ "$(jq -r .dogrulandi "$T/backups/$AD6.json")" = true ] && ok "yedek alındı ve doğrulandı ($AD6)" || olmadi "yedek isteği: $(cat "$T/yedek-durum/on-yedek/$I6.json")"
jq -e --arg a "$AD6" '[.yedekler[].ad] | index($a) != null' "$T/yedek-durum/yedekler.json" >/dev/null && ok "yeni yedek listede" || olmadi "yeni yedek listede yok"
[ "$(sayim artlift_yt)" = "$SIMDI_SAYIM" ] && [ ! -e "$T/yedek-durum/sonuclar/$I6.json" ] && [ -z "$(ls "$T/yedek-istek")" ] && ok "veri değişmedi, geri dönüş sonucu yazılmadı" || olmadi "yedek isteği yan etki yaptı"
rm -f "$T/backups/$AD6".*
( . "$REPO_YEDEK/ortak.sh"; liste_yaz )

echo "== İkinci (sunucu dışı) kopya (mimari-01)"
jq -e '.tanimli == false' "$T/yedek-durum/dis-kopya.json" >/dev/null && ok "hedef tanımlı değilken: kopya yok, durum 'tanımlı değil'" || olmadi "dis-kopya.json (hedef yok)"
mkdir -p "$T/dis-disk"
echo "BACKUP_COPY_TARGET='$T/dis-disk'" >> "$T/.env.runtime"
ADK="$("$REPO_YEDEK/yedek-al.sh" --tur elle 2>"$T/yedek.log")" || { cat "$T/yedek.log"; olmadi "kopyalı yedek alınamadı"; }
(cd "$T/dis-disk" && sha256sum --status -c "$ADK.tar.gpg.sha256") && [ -f "$T/dis-disk/$ADK.json" ] && ok "arşiv, sha256 ve üst bilgi dış dizine kopyalandı" || olmadi "dış kopya dosyaları"
jq -e --arg a "$ADK" '.tanimli == true and .sonDenemeBasarili == true and .sonBasari != null and .sonAd == $a' "$T/yedek-durum/dis-kopya.json" >/dev/null && ok "dis-kopya.json: başarılı" || olmadi "dis-kopya.json (başarılı)"
grep -q "dis-disk" "$T/yedek-durum/dis-kopya.json" && olmadi "durum dosyasında hedef adresi var" || ok "durum dosyasında hedef adresi yok"
SON_BASARI="$(jq -r .sonBasari "$T/yedek-durum/dis-kopya.json")"
rmdir "$T/dis-disk" 2>/dev/null || rm -rf "$T/dis-disk"
sleep 1
ADK2="$("$REPO_YEDEK/yedek-al.sh" --tur elle 2>"$T/yedek.log")" && ok "dış disk yokken yedek yine alındı ($ADK2)" || { cat "$T/yedek.log"; olmadi "dış disk yokken yedek alınamadı"; }
[ ! -e "$T/dis-disk" ] && ok "olmayan hedef dizini yaratılmadı (yerel diske yazılmadı)" || olmadi "hedef dizin yaratıldı"
jq -e --arg s "$SON_BASARI" '.tanimli == true and .sonDenemeBasarili == false and .sonBasari == $s' "$T/yedek-durum/dis-kopya.json" >/dev/null && ok "dis-kopya.json: başarısız, son başarı korunur" || olmadi "dis-kopya.json (başarısız)"
sed -i '/^BACKUP_COPY_TARGET=/d' "$T/.env.runtime"
"$REPO_YEDEK/izle.sh" 2>/dev/null
jq -e '.tanimli == false' "$T/yedek-durum/dis-kopya.json" >/dev/null && ok "hedef kaldırılınca izleme 'tanımlı değil' yazar" || olmadi "izleme dis-kopya"
rm -f "$T/backups/$ADK".* "$T/backups/$ADK2".*
( . "$REPO_YEDEK/ortak.sh"; liste_yaz )

echo "== Dosyalar artımlı (mimari-02; varsayılan kapalı)"
[ "$(jq -r .dosyaTuru "$T/backups/$AD.json")" = tam ] && ok "varsayılan: dosyalar her yedekte tam" || olmadi "varsayılan dosya türü"
export DOSYA_MODU=artimli TABAN_PAY_SN=0
sleep 1
head -c 3000000 /dev/urandom > "$DEPO_YOLU/buyuk.bin"
sleep 1
B1="$("$REPO_YEDEK/yedek-al.sh" --tur elle 2>"$T/yedek.log")" || { cat "$T/yedek.log"; olmadi "taban yedeği alınamadı"; }
[ "$(jq -r .dosyaTuru "$T/backups/$B1.json")" = tam ] && ok "fark deponun yarısını geçince yeni taban (tam) alınır" || olmadi "taban türü: $(jq -r .dosyaTuru "$T/backups/$B1.json")"
sleep 2
mkdir -p "$DEPO_YOLU/2027/01"
echo "yeni fotoğraf" > "$DEPO_YOLU/2027/01/yeni.jpg"
rm -f "$DEPO_YOLU/2026/12/foto.jpg"
OZET2="$(dosya_ozeti "$DEPO_YOLU")"
B2="$("$REPO_YEDEK/yedek-al.sh" --tur elle 2>"$T/yedek.log")" || { cat "$T/yedek.log"; olmadi "fark yedeği alınamadı"; }
jq -e --arg b "$B1" '.dosyaTuru == "fark" and .dosyaTabani == $b and .dogrulandi == true' "$T/backups/$B2.json" >/dev/null && ok "ikinci yedek fark: tabanı $B1, doğrulandı" || olmadi "fark üst bilgisi: $(jq -c '{dosyaTuru, dosyaTabani, dogrulandi}' "$T/backups/$B2.json")"
[ "$(stat -c %s "$T/backups/$B2.tar.gpg")" -lt $(($(stat -c %s "$T/backups/$B1.tar.gpg") / 2)) ] && ok "fark arşivi tabandan çok küçük ($(stat -c %s "$T/backups/$B2.tar.gpg") / $(stat -c %s "$T/backups/$B1.tar.gpg") bayt)" || olmadi "fark arşivi küçülmedi"
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$T/.yedek-parolasi" -d "$T/backups/$B2.tar.gpg" | tar -tf - > "$T/fark.liste"
grep -q '^dosyalar/2027/01/yeni.jpg$' "$T/fark.liste" && ! grep -q 'buyuk.bin' "$T/fark.liste" && grep -qx 'dosya-listesi' "$T/fark.liste" && ok "fark arşivinde yalnız yeni dosya + tam dosya listesi" || olmadi "fark arşivi içeriği: $(tr '\n' ' ' < "$T/fark.liste")"
( . "$REPO_YEDEK/ortak.sh"; yedek_sil "$B1" 2>/dev/null )
[ -f "$T/backups/$B1.tar.gpg" ] && ok "başka yedeğin tabanı olan yedek silinmez" || olmadi "taban silindi"
rm -f "$DEPO_YOLU/2027/01/yeni.jpg" "$DEPO_YOLU/buyuk.bin"
echo "sonradan eklenen" > "$DEPO_YOLU/fazla.txt"
if "$REPO_YEDEK/geri-yukle.sh" "$B2" --evet --acil-yedek-yok 2>"$T/geri.log"; then ok "fark yedeğine geri dönüş tamamlandı"; else cat "$T/geri.log"; olmadi "fark yedeğine geri dönüş"; fi
[ "$(dosya_ozeti "$DEPO_YOLU")" = "$OZET2" ] && ok "dosyalar fark yedeğinin anında (taban + fark; silinen geri gelmedi, fazla dosya gitti)" || olmadi "fark dönüşünde dosyalar farklı"
mv "$T/backups/$B1.tar.gpg" "$T/taban.sakla"
"$REPO_YEDEK/yedek-dogrula.sh" "$B2" 2>/dev/null && olmadi "tabanı olmayan fark doğrulandı" || ok "tabanı kaybolan fark yedeği doğrulanmaz"
rm -f "$DEPO_YOLU/fazla2.txt"; echo x > "$DEPO_YOLU/fazla2.txt"
"$REPO_YEDEK/geri-yukle.sh" "$B2" --evet --acil-yedek-yok 2>/dev/null && olmadi "tabansız fark yedeğine dönüldü" || ok "tabansız fark yedeğine dönülmez"
[ -f "$DEPO_YOLU/fazla2.txt" ] && [ ! -e "$DEPO_YOLU/.geri-yeni" ] && [ ! -e "$DEPO_YOLU/.geri-eski" ] && ok "başarısız dönüşte dosyalar eski hâlinde" || olmadi "başarısız dönüş dosyaları bozdu"
mv "$T/taban.sakla" "$T/backups/$B1.tar.gpg"
rm -f "$DEPO_YOLU/fazla2.txt"
B3="$("$REPO_YEDEK/yedek-al.sh" --tur elle 2>"$T/yedek.log")" || { cat "$T/yedek.log"; olmadi "dönüş sonrası yedek alınamadı"; }
[ "$(jq -r .dosyaTuru "$T/backups/$B3.json")" = tam ] && ok "yedekten dönüşten sonraki ilk yedek yeniden tam (yeni taban)" || olmadi "dönüş sonrası tür: $(jq -r .dosyaTuru "$T/backups/$B3.json")"
unset DOSYA_MODU TABAN_PAY_SN
rm -f "$T/backups/$B2".* "$T/backups/$B1".* "$T/backups/$B3".*
( . "$REPO_YEDEK/ortak.sh"; liste_yaz )

echo "== Saklama kuralı"
for g in $(seq 1 20); do
  d="$(date -d "-$g day" +%Y%m%d)"
  for uz in tar.gpg tar.gpg.sha256 json; do : > "$T/backups/artlift-$d-023000-gece.$uz"; done
done
for g in 1 2 3 4 5; do
  d="$(date -d "-$g day" +%Y%m%d)"
  for uz in tar.gpg tar.gpg.sha256 json; do : > "$T/backups/artlift-$d-223000-yayin.$uz"; done
done
( . "$REPO_YEDEK/ortak.sh"; saklama_temizle 2>/dev/null )
gece_n=$(ls "$T/backups" | grep -c 'gece\.tar\.gpg$' || true)
yayin_n=$(ls "$T/backups" | grep -c 'yayin\.tar\.gpg$' || true)
en_eski=$(ls "$T/backups" | grep 'gece\.tar\.gpg$' | sort | head -n 1)
# 20 eski + bugünkü gece: 14 günden eskiler silinir (bugün + 1..14 gün = 15 kalır)
[ "$gece_n" = 15 ] && ok "gece yedekleri 14 gün ($gece_n dosya, en eski $en_eski)" || olmadi "gece sayısı $gece_n"
[ "$yayin_n" = 3 ] && ok "yayın yedeklerinin son 3'ü" || olmadi "yayın sayısı $yayin_n"
# guvenlik-12: aylık saklama (varsayılan kapalı). Açıkken her ayın ilk gece yedeği 12 ay kalır, diğerleri 14 günde silinir.
ay_basi="$(date +%Y-%m-01)"
a1="$(date -d "$ay_basi -2 month" +%Y%m%d)"; a2="$(date -d "$ay_basi -2 month +1 day" +%Y%m%d)"
b1="$(date -d "$ay_basi -3 month +4 day" +%Y%m%d)"; b2="$(date -d "$ay_basi -3 month +8 day" +%Y%m%d)"
c1="$(date -d "$ay_basi -14 month" +%Y%m%d)"
for d in $a1 $a2 $b1 $b2 $c1; do
  for uz in tar.gpg tar.gpg.sha256 json; do : > "$T/backups/artlift-$d-023000-gece.$uz"; done
done
( . "$REPO_YEDEK/ortak.sh"; AYLIK_SAKLAMA_AY=12 saklama_temizle 2>/dev/null )
var() { [ -e "$T/backups/artlift-$1-023000-gece.tar.gpg" ]; }
var "$a1" && var "$b1" && ok "aylık saklama açık: ayın ilk gece yedeği kaldı" || olmadi "aylık yedek silindi"
! var "$a2" && ! var "$b2" && ok "aylık saklama açık: ayın diğer eski yedekleri silindi" || olmadi "ayın ikinci yedeği kaldı"
! var "$c1" && ok "aylık saklama açık: 12 aydan eski aylık yedek silindi" || olmadi "14 aylık yedek kaldı"
[ "$(ls "$T/backups" | grep -c 'gece\.tar\.gpg$' || true)" = 17 ] && ok "son 14 günün gece yedekleri etkilenmedi" || olmadi "gece sayısı (aylık açıkken) $(ls "$T/backups" | grep -c 'gece\.tar\.gpg$')"
( . "$REPO_YEDEK/ortak.sh"; saklama_temizle 2>/dev/null )
! var "$a1" && ! var "$b1" && ok "aylık saklama kapalıyken (varsayılan) eski davranış: 14 günden eskiler silinir" || olmadi "varsayılan davranış değişmiş"
for f in "$T/backups"/*; do [ -s "$f" ] || rm -f "$f"; done

echo
echo "Sonuç: $gecen geçti, $kalan olmadı"
[ "$kalan" = 0 ]
