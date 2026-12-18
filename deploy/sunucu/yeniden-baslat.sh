#!/bin/bash
# Aşama 15: güvenlik güncellemesi yeniden başlatma istediyse pazar 04:00'te yeniden başlatır
# (artlift-yeniden-baslat.timer). Yedek veya geri dönüş sürüyorsa bitmesi beklenir.
set -euo pipefail
[ -f /var/run/reboot-required ] || exit 0
exec 9>/run/artlift-yedek.lock
flock -w 7200 9 || { echo "Yedek/geri dönüş 2 saattir sürüyor; yeniden başlatma ertelendi"; exit 0; }
echo "Güvenlik güncellemesi için yeniden başlatılıyor: $(cat /var/run/reboot-required.pkgs 2>/dev/null | tr '\n' ' ')"
systemctl reboot
