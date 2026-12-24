#!/usr/bin/env node
/**
 * Uygulama simgelerini TEK kaynaktan üretir (denetim 24.12.2026, marka-01): tarayıcı sekmesi, ana ekran simgesi,
 * bildirim rozeti ve telefon uygulamasının simgesi/açılış görseli aynı işaretten çıkar; biri değişince diğeri eski
 * kalmaz. Yeni logo/simge geldiğinde yalnız bu betik çalıştırılır.
 *
 * Kullanım (apps/web içinde):
 *   node scripts/brand-icons.mjs --mark <simge.svg|png> [--mono <tek-renk-beyaz.svg|png>] [--bg "#3e6cbd"] [--out <klasör>]
 *
 *   --mark  Kare alana sığan simge (logonun küçük boyda okunan işareti). Saydam zeminli olmalı.
 *   --mono  Bildirim simgesi için tek renk (beyaz, saydam zeminli) sürüm. Verilmezse bildirim simgelerine dokunulmaz
 *           (Android bildirim çubuğu yalnız tek renk siluet gösterir; renkli simge beyaz kare olarak çıkar).
 *   --bg    Simge zemini (varsayılan marka mavisi). app.config.ts > adaptiveIcon.backgroundColor ile aynı olmalı.
 *   --out   Çıktı kökü (varsayılan depo kökü; denemek için boş bir klasör verin).
 *
 * Çizim için projedeki Playwright (Chromium) kullanılır; ek paket gerekmez. PW_CHROMIUM_PATH tanımlıysa o tarayıcı.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
if (!args.mark) {
  console.error('Eksik: --mark <simge dosyası>. Ayrıntı için dosyanın başındaki açıklamaya bakın.');
  process.exit(1);
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const out = resolve(args.out ?? repo);
const bg = args.bg ?? '#3e6cbd';
const dataUrl = (file) => {
  const mime = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' }[extname(file).toLowerCase()];
  if (!mime) throw new Error(`Desteklenmeyen dosya türü: ${file} (svg, png, webp)`);
  return `data:${mime};base64,${readFileSync(resolve(file)).toString('base64')}`;
};

/**
 * size: kenar (px) · scale: simgenin kareye oranı · bg: zemin (null = saydam) · radius: köşe oranı.
 * Maskelenebilir ve Android uyarlanır simgede işaret güvenli alanda (ortadaki %60) kalır.
 */
const TARGETS = [
  { file: 'apps/web/public/icon-192.png', size: 192, scale: 0.62, bg, radius: 0.22 },
  { file: 'apps/web/public/icon-512.png', size: 512, scale: 0.62, bg, radius: 0.22 },
  { file: 'apps/web/public/icon-maskable-512.png', size: 512, scale: 0.5, bg, radius: 0 },
  { file: 'apps/web/public/apple-touch-icon.png', size: 180, scale: 0.62, bg, radius: 0 },
  { file: 'apps/mobile/assets/icon.png', size: 1024, scale: 0.62, bg, radius: 0 },
  { file: 'apps/mobile/assets/adaptive-icon.png', size: 1024, scale: 0.5, bg: null, radius: 0 },
  { file: 'apps/mobile/assets/splash-icon.png', size: 512, scale: 0.9, bg: null, radius: 0 },
];
const MONO_TARGETS = [
  { file: 'apps/web/public/badge-96.png', size: 96, scale: 0.86, bg: null, radius: 0 },
  { file: 'apps/mobile/assets/notification-icon.png', size: 96, scale: 0.86, bg: null, radius: 0 },
];

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function draw(src, t) {
  await page.setViewportSize({ width: t.size, height: t.size });
  await page.setContent(
    `<body style="margin:0;background:transparent"><div style="width:${t.size}px;height:${t.size}px;display:flex;align-items:center;justify-content:center;background:${t.bg ?? 'transparent'};border-radius:${t.radius * t.size}px">` +
      `<img src="${src}" style="width:${t.scale * 100}%;height:${t.scale * 100}%;object-fit:contain"></div></body>`,
  );
  await page.waitForFunction(() => document.images[0]?.complete && document.images[0].naturalWidth > 0);
  const target = join(out, t.file);
  mkdirSync(dirname(target), { recursive: true });
  await page.screenshot({ path: target, omitBackground: true, clip: { x: 0, y: 0, width: t.size, height: t.size } });
  console.log(`yazıldı  ${t.file}  ${t.size}x${t.size}`);
}
for (const t of TARGETS) await draw(dataUrl(args.mark), t);
if (args.mono) for (const t of MONO_TARGETS) await draw(dataUrl(args.mono), t);
else console.log('--mono verilmedi: bildirim simgeleri (badge-96.png, notification-icon.png) değiştirilmedi.');
await browser.close();
console.log('Bitti. Tarayıcı sekmesi için apps/web/public/icon.svg dosyasını da aynı işaretle değiştirin (SVG elle kopyalanır).');
