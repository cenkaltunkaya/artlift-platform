#!/bin/bash
# Günlük yedek: veritabanı + yüklenen dosyalar. 14 gün saklanır.
set -euo pipefail
cd /opt/artlift
d=$(date +%Y%m%d-%H%M)
docker compose exec -T postgres pg_dump -U artlift -d artlift --no-owner | gzip > "backups/veritabani-$d.sql.gz.tmp"
mv "backups/veritabani-$d.sql.gz.tmp" "backups/veritabani-$d.sql.gz"
docker run --rm -v artlift_storage:/s:ro -v /opt/artlift/backups:/b alpine tar -czf "/b/dosyalar-$d.tar.gz" -C /s .
find backups -name '*.gz' -mtime +14 -delete
echo "$(date) yedek tamam"
