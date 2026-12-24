#!/usr/bin/env node
// Denetim 24.12.2026, guvenlik-25: repoya yanlışlıkla gizli bilgi (anahtar, belirteç) girmesin.
// Yalnız "kesin gizli bilgi" kalıplarına bakar (yanlış alarm vermesin diye); git'in izlediği dosyaları tarar.
// Kullanım: node infra/ci/gizli-tara.mjs   (bulursa 1 ile çıkar; değerin kendisini YAZMAZ)
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const KALIPLAR = [
  ['özel anahtar (PEM)', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['GitHub belirteci', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ['AWS erişim anahtarı', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Slack belirteci', /\bxox[abprs]-[A-Za-z0-9-]{20,}\b/],
  ['Stripe canlı anahtarı', /\b[sr]k_live_[A-Za-z0-9]{20,}\b/],
  ['Google API anahtarı', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Expo erişim belirteci', /\bexpo_[A-Za-z0-9_-]{30,}\b/],
];
// Repoda durması yasak dosya adları (içeriğine bakılmadan).
const YASAK_AD = /(^|\/)(\.env(\.(local|production|runtime))?|id_(rsa|ed25519)|.*\.(pem|p12|pfx|jks|keystore)|google-services\.json|GoogleService-Info\.plist)$/;
const ATLA = /(^|\/)(pnpm-lock\.yaml|.*\.(png|jpe?g|gif|webp|ico|pdf|ttf|otf|woff2?|zip|gz|mp3|wav))$/i;
const BU_DOSYA = 'infra/ci/gizli-tara.mjs';

const dosyalar = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
const bulgular = [];
for (const f of dosyalar) {
  if (f === BU_DOSYA) continue;
  if (YASAK_AD.test(f)) bulgular.push(`${f}: bu adla dosya repoda durmamalı`);
  if (ATLA.test(f)) continue;
  let metin;
  try {
    if (statSync(f).size > 2 * 1024 * 1024) continue;
    metin = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  const satirlar = metin.split('\n');
  for (const [ad, re] of KALIPLAR) {
    const i = satirlar.findIndex((s) => re.test(s));
    if (i >= 0) bulgular.push(`${f}:${i + 1}: ${ad}`);
  }
}
if (bulgular.length) {
  console.error('Gizli bilgi taraması: şüpheli kayıt bulundu (değerler güvenlik için yazılmadı):');
  for (const b of bulgular) console.error('  - ' + b);
  console.error('Gerçekse: anahtarı hemen iptal edip yenileyin, dosyadan çıkarın. Yanlış alarmsa infra/ci/gizli-tara.mjs içindeki kalıbı daraltın.');
  process.exit(1);
}
console.log(`Gizli bilgi taraması temiz: ${dosyalar.length} dosya denetlendi.`);
