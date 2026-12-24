#!/bin/bash
# Aşama 15: yedek betiklerini, bakım sayfasını, paylaşılan dizinleri ve systemd zamanlayıcılarını kurar.
# server-setup.sh her yayında çağırır; tekrar çalıştırmak güvenlidir. Ayrıntı: docs/02-mimari.md 15.1.
set -euo pipefail
DEPLOY="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$DEPLOY/.." && pwd)"
A=/opt/artlift

# Betikler (root'a ait, yalnız root okur/çalıştırır)
install -d -m 700 -o root -g root "$A/bin" "$A/bin/yedek"
for f in "$DEPLOY"/yedek/*.sh; do
  case "$(basename "$f")" in test-yerel.sh) continue ;; esac
  install -m 700 -o root -g root "$f" "$A/bin/yedek/"
done
install -m 700 -o root -g root "$DEPLOY/sunucu/imaj-guncelle.sh" "$DEPLOY/sunucu/yeniden-baslat.sh" "$A/bin/"
# guvenlik-15: takılan program kutusunu yeniden başlatan sağlık kontrolü
install -m 700 -o root -g root "$DEPLOY/sunucu/saglik-izle.sh" "$A/bin/"

# Paylaşılan dizinler: durum (root yazar, API salt okur), istek (yalnız API yazar: kapsayıcıdaki node = uid 1000)
install -d -m 700 -o root -g root "$A/backups"
install -d -m 755 -o root -g root "$A/yedek-durum" "$A/yedek-durum/sonuclar" "$A/bakim"
install -d -m 700 -o root -g root "$A/yedek-durum/istekler"
install -d -m 700 -o 1000 -g 1000 "$A/yedek-istek"

# Bakım sayfası: metinler çeviri dosyasından (packages/i18n/messages/*.json → maintenancePage) gömülür.
metinler=$(jq -c -n --slurpfile tr "$REPO/packages/i18n/messages/tr.json" --slurpfile en "$REPO/packages/i18n/messages/en.json" \
  '{tr: $tr[0].maintenancePage, en: $en[0].maintenancePage}')
python3 -I -c '
import sys
sablon, metin, hedef = sys.argv[1], sys.argv[2], sys.argv[3]
html = open(sablon, encoding="utf-8").read().replace("/*METINLER*/ {}", metin.replace("</", "<\\/"))
open(hedef, "w", encoding="utf-8").write(html)
' "$DEPLOY/bakim/index.html" "$metinler" "$A/bakim/index.html.yeni"
chmod 644 "$A/bakim/index.html.yeni"
mv -f "$A/bakim/index.html.yeni" "$A/bakim/index.html"

# Eski cron yedeği (Aşama 15 öncesi) yerine systemd zamanlayıcısı
rm -f /etc/cron.d/artlift-yedek

degisti=""
for f in "$DEPLOY"/systemd/*; do
  hedef="/etc/systemd/system/$(basename "$f")"
  if ! cmp -s "$f" "$hedef"; then
    install -m 644 -o root -g root "$f" "$hedef"
    degisti=1
  fi
done
[ -n "$degisti" ] && systemctl daemon-reload
systemctl enable --now artlift-yedek.timer artlift-yedek-izle.timer artlift-yedek-deneme.timer \
  artlift-yeniden-baslat.timer artlift-imaj-guncelle.timer artlift-geri-yukleme.path >/dev/null 2>&1
# guvenlik-15: ayrı satırda ve hataya dayanıklı (bu zamanlayıcı açılamazsa yayın durmaz).
systemctl enable --now artlift-saglik-izle.timer >/dev/null 2>&1 || echo "UYARI: artlift-saglik-izle zamanlayıcısı açılamadı"
echo "== Yedek zamanlayıcıları: $(systemctl list-timers --no-legend 'artlift-*' 2>/dev/null | wc -l) etkin, sıradaki gece yedeği: $(systemctl show -p NextElapseUSecRealtime --value artlift-yedek.timer 2>/dev/null || echo '?')"
