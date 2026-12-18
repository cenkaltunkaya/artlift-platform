# Tek imaj: API ve web aynı derlemeden çalışır (komutları docker-compose.yml belirler).
FROM node:22-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY . .
# Telefon uygulaması (apps/mobile) imaja girmez: .dockerignore yalnız package.json'unu bırakır (kilit dosyası
# tutarlı kalsın), kurulum ve derleme onu hariç tutar (Aşama 15: disk 40 GB; ~1040 yerine ~570 paket).
RUN pnpm install --frozen-lockfile --filter '!mobile'
# Next.js yönlendirmeleri ve harita anahtarı derleme anında sabitlenir.
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=""
ENV API_URL=http://api:4000 \
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY \
    DATABASE_URL=postgresql://derleme@localhost/derleme
RUN pnpm -r --filter '!mobile' build

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 TZ=Europe/Istanbul
WORKDIR /app
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
