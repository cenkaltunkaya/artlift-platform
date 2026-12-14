#!/bin/sh
# Veritabanı ilk oluşturulurken bir kez çalışır: uygulamanın RLS'e tabi rolü.
set -eu
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v pw="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE artlift_app LOGIN PASSWORD :'pw';
GRANT CONNECT ON DATABASE artlift TO artlift_app;
SQL
