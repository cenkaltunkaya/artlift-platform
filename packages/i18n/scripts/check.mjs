// Çeviri dosyalarını denetler: tüm dillerde aynı anahtarlar ve aynı {değişkenler} bulunmalı.
// Ayrıca API'nin döndürdüğü hata kodlarının ve kodda kullanılan errors.* anahtarlarının karşılığı olmalı.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectAuditActions, hasAuditLabel } from './audit-actions.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..', '..');
const LOCALES = ['tr', 'en'];
const BASE = 'tr';

const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, String(v)]],
  );
// ICU çoğul seçeneklerinin içini değil, yalnızca üst düzey değişken adlarını alır.
const vars = (s) => new Set([...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*(?:[,}])/g)].map((m) => m[1]));

const data = Object.fromEntries(
  LOCALES.map((l) => [l, new Map(flatten(JSON.parse(readFileSync(join(root, 'messages', `${l}.json`), 'utf8'))))]),
);
const problems = [];
const base = data[BASE];

for (const l of LOCALES) {
  if (l === BASE) continue;
  for (const [k, v] of base) {
    if (!data[l].has(k)) problems.push(`[${l}] eksik anahtar: ${k}`);
    else {
      const a = [...vars(v)].sort().join(',');
      const b = [...vars(data[l].get(k))].sort().join(',');
      if (a !== b) problems.push(`[${l}] değişkenler farklı: ${k} (${BASE}: {${a}} / ${l}: {${b}})`);
    }
    if (data[l].get(k) === '') problems.push(`[${l}] boş metin: ${k}`);
  }
  for (const k of data[l].keys()) if (!base.has(k)) problems.push(`[${l}] fazladan anahtar: ${k}`);
}

// Koddaki errors.* anahtarları ve API hata kodları.
const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    if (['node_modules', 'generated', 'dist', '.next'].includes(f)) return [];
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
const sources = [join(repo, 'apps/api/src'), join(repo, 'apps/web/src'), join(repo, 'packages/shared/src'), join(repo, 'apps/mobile/src'), join(repo, 'apps/mobile/app')]
  .flatMap((d) => {
    try {
      return walk(d);
    } catch {
      return [];
    }
  })
  .map((f) => readFileSync(f, 'utf8'));
const used = new Set();
for (const src of sources) {
  for (const m of src.matchAll(/['"`]errors\.([a-z_]+)['"`]/g)) used.add(m[1]);
  for (const m of src.matchAll(/new AppError\([^,]+,\s*'([A-Z_]+)'/g)) used.add(m[1].toLowerCase());
  for (const m of src.matchAll(/Errors\.(?:conflict|badRequest)\('([A-Z_]+)'/g)) used.add(m[1].toLowerCase());
}
for (const k of used) if (!base.has(`errors.${k}`)) problems.push(`[${BASE}] koddaki hata anahtarının çevirisi yok: errors.${k}`);

// İşlem geçmişi: API'deki her denetim eyleminin her dilde okunur adı olmalı (hata avı H1).
const audit = collectAuditActions(join(repo, 'apps/api/src'));
for (const tpl of audit.unknownTemplates) problems.push(`şablonlu denetim eylemi tanınmadı (audit-actions.mjs DYNAMIC_AUDIT_ACTIONS'a ekleyin): ${tpl}`);
for (const l of LOCALES) {
  const messages = JSON.parse(readFileSync(join(root, 'messages', `${l}.json`), 'utf8'));
  for (const a of audit.actions) if (!hasAuditLabel(messages, a)) problems.push(`[${l}] işlem geçmişi eyleminin adı yok: audit.actions.${a}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} sorun bulundu.`);
  process.exit(1);
}
console.log(`Çeviriler tamam: ${base.size} anahtar × ${LOCALES.length} dil, ${used.size} hata kodu, ${audit.actions.length} işlem geçmişi eylemi denetlendi.`);
