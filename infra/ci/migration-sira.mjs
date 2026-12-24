#!/usr/bin/env node
// Denetim 24.12.2026, mimari-14: veritabanı değişiklik (migration) klasörlerinin adı sırayı belirler.
// Bu betik üç şeyi denetler:
//   1) Her klasör adı "14 haneli damga + _ + küçük harfli ad" biçimindedir.
//   2) Aynı damgayı iki klasör paylaşmaz (eski, dondurulmuş istisna aşağıda).
//   3) --taban <git-ref> verilirse: o dalda OLMAYAN (yeni) her klasörün damgası, o daldaki en büyük damgadan büyüktür.
//      Yani yeni değişiklik sıranın SONUNA eklenir; eskilerin arasına giremez.
// Kullanım:  node infra/ci/migration-sira.mjs [--dizin apps/api/prisma/migrations] [--taban origin/main]
// Kural ve adlandırma: apps/api/prisma/README.md
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** 29.12.2026'da üç ayrı dalda aynı damga kullanıldı; canlıda uygulanmış oldukları için yeniden adlandırılamaz. Yeni istisna EKLENMEZ. */
export const DONMUS_AYNI_DAMGA = ['20261229140000'];

/** @returns {string[]} hata iletileri (boşsa sorun yok) */
export function migrationHatalari(adlar, tabanAdlari = null) {
  const hatalar = [];
  const gorulen = new Map();
  for (const ad of adlar) {
    if (!/^\d{14}_[a-z0-9_]+$/.test(ad)) {
      hatalar.push(`Biçim hatalı: "${ad}" (beklenen: 14 haneli damga + _ + kucuk_harfli_ad)`);
      continue;
    }
    const damga = ad.slice(0, 14);
    const onceki = gorulen.get(damga);
    if (onceki && !DONMUS_AYNI_DAMGA.includes(damga)) hatalar.push(`Aynı damga iki klasörde: "${onceki}" ve "${ad}"`);
    gorulen.set(damga, ad);
  }
  if (tabanAdlari && tabanAdlari.length > 0) {
    const taban = new Set(tabanAdlari);
    const enBuyuk = [...tabanAdlari].sort().at(-1);
    for (const ad of adlar) {
      if (taban.has(ad)) continue;
      if (ad.slice(0, 14) <= enBuyuk.slice(0, 14)) {
        hatalar.push(`Yeni klasör "${ad}" sıranın sonunda değil: damgası ana daldaki son klasörden ("${enBuyuk}") büyük olmalı.`);
      }
    }
  }
  return hatalar;
}

function arg(ad) {
  const i = process.argv.indexOf(ad);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const dizin = arg('--dizin') ?? 'apps/api/prisma/migrations';
  const tabanRef = arg('--taban');
  const adlar = readdirSync(dizin, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  let tabanAdlari = null;
  if (tabanRef) {
    try {
      tabanAdlari = execFileSync('git', ['ls-tree', '-d', '--name-only', `${tabanRef}:${dizin}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        .split('\n').map((s) => s.trim()).filter(Boolean);
    } catch {
      // Ana dal alınamadıysa (sığ kopya, ağ) sıra karşılaştırması atlanır; biçim ve tekillik yine denetlenir.
      console.log(`::warning title=Migration sırası::"${tabanRef}" okunamadı; ana dalla sıra karşılaştırması atlandı.`);
    }
  }
  const hatalar = migrationHatalari(adlar, tabanAdlari);
  if (hatalar.length > 0) {
    for (const h of hatalar) console.error(`HATA: ${h}`);
    console.error('Kural: apps/api/prisma/README.md');
    process.exit(1);
  }
  console.log(`Migration adları tamam (${adlar.length} klasör${tabanAdlari ? `, ana dalda ${tabanAdlari.length}` : ''}).`);
}
