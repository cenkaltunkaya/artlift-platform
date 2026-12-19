// İşlem geçmişi (audit_log) eylem adlarını API kaynak kodundan çıkarır. Hata avı H1 (19.12.2026): eylemlerin çoğu
// ekranda ham kod ("workorder.deliver") olarak görünüyordu. Her eylemin tr/en okunur adı olmalı; yeni eylem
// eklenip çevirisi unutulursa i18n denetimi ve API testi kırılır.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    if (['node_modules', 'generated', 'dist'].includes(f)) return [];
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });

/** `action:` sonrasındaki ifadeyi üst düzey virgül veya kapanan paranteze kadar okur. */
function valueAfter(src, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) return src.slice(start, i);
      depth--;
    } else if ((c === ',' || c === ';') && depth === 0) return src.slice(start, i);
  }
  return src.slice(start);
}

/**
 * Kodda değişkenle kurulan eylem adları (şablon metni). Yeni bir şablonlu eylem eklenirse buraya da yazılmalı;
 * aksi halde test "şablonlu eylem tanınmadı" diye kırılır.
 */
export const DYNAMIC_AUDIT_ACTIONS = {
  'settings.${key}': ['settings.quote', 'settings.contract'],
  'attendance.${input.kind.toLowerCase()}': ['attendance.check_in', 'attendance.check_out'],
  'leave.${input.kind.toLowerCase()}': ['leave.opening', 'leave.adjustment'],
  'stock.${input.type.toLowerCase()}': ['stock.in', 'stock.out', 'stock.transfer', 'stock.count', 'stock.usage', 'stock.reversal'],
  'building.location_from_${ctx.ref.type}': ['building.location_from_maintenance', 'building.location_from_fault', 'building.location_from_workOrder'],
  '${type}.manager_sms': ['maintenance.manager_sms', 'fault.manager_sms'],
};

/** Yedek izleyicideki sabit tablo (ACTION = {...}) gibi `action:` dışında tanımlanan eylemler. */
const EXTRA_AUDIT_ACTIONS = ['system.backup_restored', 'system.backup_restore_failed', 'system.backup_restore_rejected'];

/** API kaynağındaki tüm denetim eylemleri. `unknownTemplates`: tanınmayan şablonlu eylemler. */
export function collectAuditActions(apiSrcDir) {
  const actions = new Set(EXTRA_AUDIT_ACTIONS);
  const unknownTemplates = [];
  for (const file of walk(apiSrcDir)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\baction:\s*/g)) {
      const v = valueAfter(src, m.index + m[0].length);
      for (const q of v.matchAll(/'([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)'/g)) actions.add(q[1]);
      for (const q of v.matchAll(/`([^`]*\$\{[^`]*)`/g)) {
        const known = DYNAMIC_AUDIT_ACTIONS[q[1]];
        if (known) known.forEach((a) => actions.add(a));
        else unknownTemplates.push(`${file}: ${q[1]}`);
      }
    }
  }
  return { actions: [...actions].sort(), unknownTemplates };
}

/** Çeviri dosyasında `audit.actions.<modül>.<eylem>` var mı. */
export function hasAuditLabel(messages, action) {
  let node = messages?.audit?.actions;
  for (const part of action.split('.')) {
    if (!node || typeof node !== 'object') return false;
    node = node[part];
  }
  return typeof node === 'string' && node.length > 0;
}
