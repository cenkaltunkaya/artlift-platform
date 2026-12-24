#!/usr/bin/env bash
# Yayın sonrası kısa deneme (denetim 24.12.2026, test-04): site DIŞ adresinden (Caddy/HTTPS üzerinden) gerçekten
# çalışıyor mu? "Sunucu ayakta" kontrolü (deploy.sh) yalnız kapsayıcının içinden bakar; bu betik kullanıcının geldiği
# yoldan dener. Hiçbir kayıt oluşturmaz, gizli bilgi istemez.
#   Kullanım: deploy/duman-testi.sh https://alanadi.com
#   Çıkış: 0 = hepsi geçti, 1 = en az biri düştü (hangisi olduğu yazılır).
# Denenenler: giriş sayfası açılıyor · web, API'ye ulaşıyor · giriş ucu yanıt veriyor (yanlış şifre "reddedildi"
# dönmeli; sunucu hatası dönmemeli) · herkese açık bir uç sunucu hatası vermiyor.
# Gerçek girişle liste ve PDF denemesi canlıda bir deneme kullanıcısı gerektirir (sahibin kararı; docs/03).
set -u

BASE="${1:-}"
if [ -z "$BASE" ]; then
  echo "Kullanım: $0 https://alanadi.com" >&2
  exit 2
fi
BASE="${BASE%/}"
hata=0

# durum <yöntem> <yol> [gövde]  → HTTP durum kodunu yazar (ulaşılamazsa 000)
durum() {
  local yontem="$1" yol="$2" govde="${3:-}"
  if [ -n "$govde" ]; then
    curl -s -o /dev/null -m 15 -w '%{http_code}' -X "$yontem" \
      -H 'content-type: application/json' -H 'x-requested-with: artlift' \
      -d "$govde" "$BASE$yol" || true
  else
    curl -s -o /dev/null -m 15 -w '%{http_code}' -X "$yontem" -H 'x-requested-with: artlift' "$BASE$yol" || true
  fi
}

# bekle <ad> <gelen kod> <kabul edilen kodlar (boşlukla)>
bekle() {
  local ad="$1" gelen="$2" kabul="$3" k
  for k in $kabul; do
    if [ "$gelen" = "$k" ]; then
      echo "  tamam   $ad ($gelen)"
      return 0
    fi
  done
  echo "  DÜŞTÜ   $ad: $gelen geldi, beklenen: $kabul"
  hata=1
  return 0
}

echo "== Yayın sonrası deneme: $BASE"
bekle "giriş sayfası açılıyor" "$(durum GET /login)" "200"
bekle "web, API'ye ulaşıyor" "$(durum GET /api/v1/health)" "200"
bekle "giriş ucu yanıt veriyor (yanlış şifre reddedilir)" \
  "$(durum POST /api/v1/auth/login '{"phone":"+905550000000","password":"duman-testi-yanlis"}')" "401 422 429"
bekle "herkese açık uç sunucu hatası vermiyor" "$(durum GET /api/v1/public/logo)" "200 204 404"

if [ "$hata" = 0 ]; then
  echo "== Deneme geçti"
else
  echo "== Deneme DÜŞTÜ"
fi
exit "$hata"
