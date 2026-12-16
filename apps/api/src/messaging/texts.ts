import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { toLocale, type MessageKind } from '@artlift/shared';

/**
 * Sunucudan giden metinler (SMS, e-posta, anlık bildirim) çeviri dosyasından gelir. Varsayılan mesaj metinleri
 * `messageTemplates.*`; anlık bildirim metni zil bildirimiyle aynı çeviri (`notifications.*`).
 */
const require = createRequire(import.meta.url);
type Tree = { [k: string]: string | Tree };
const cache = new Map<string, Tree>();

function load(locale: string): Tree {
  const loc = toLocale(locale);
  let tree = cache.get(loc);
  if (!tree) {
    tree = JSON.parse(readFileSync(require.resolve(`@artlift/i18n/messages/${loc}.json`), 'utf8')) as Tree;
    cache.set(loc, tree);
  }
  return tree;
}

/** Noktalı anahtarla çeviri (yoksa undefined). */
export function tr(locale: string, key: string): string | undefined {
  let node: string | Tree | undefined = load(locale);
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function trSection(locale: string, key: string): Tree | undefined {
  let node: string | Tree | undefined = load(locale);
  for (const part of key.split('.')) {
    if (!node || typeof node === 'string') return undefined;
    node = node[part];
  }
  return node && typeof node === 'object' ? node : undefined;
}

/** Eşleşen kapanış süslü parantezinin konumu. */
function closing(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * ICU biçiminin sunucuda kullanılan alt kümesi: `{ad}` ve `{sayı, plural, =0 {...} one {...} other {...}}` (`#` = sayı).
 * Zil bildirimi metinlerini anlık bildirimde aynı biçimde göstermek için.
 */
export function formatIcu(text: string, params: Record<string, unknown>, locale = 'tr'): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c !== '{') {
      out += c;
      i++;
      continue;
    }
    const end = closing(text, i);
    if (end < 0) return out + text.slice(i);
    const inner = text.slice(i + 1, end);
    const m = /^\s*([A-Za-z_]\w*)\s*(?:,\s*plural\s*,([\s\S]*))?$/.exec(inner);
    if (!m) {
      out += text.slice(i, end + 1);
    } else if (m[2] === undefined) {
      const v = params[m[1]!];
      out += v === undefined || v === null ? '' : String(v);
    } else {
      const n = Number(params[m[1]!] ?? 0);
      const options = new Map<string, string>();
      const body = m[2];
      let j = 0;
      while (j < body.length) {
        const sel = /^\s*(=\d+|[a-z]+)\s*\{/.exec(body.slice(j));
        if (!sel) break;
        const open = j + sel[0].length - 1;
        const close = closing(body, open);
        if (close < 0) break;
        options.set(sel[1]!, body.slice(open + 1, close));
        j = close + 1;
      }
      const rule = new Intl.PluralRules(locale === 'tr' ? 'tr-TR' : 'en-GB').select(n);
      const chosen = options.get(`=${n}`) ?? options.get(rule) ?? options.get('other') ?? '';
      out += formatIcu(chosen.replace(/#/g, String(n)), params, locale);
    }
    i = end + 1;
  }
  return out;
}

/** Varsayılan mesaj metni (firmanın düzenlemesi yoksa). */
export function defaultTemplate(kind: MessageKind, channel: 'SMS' | 'EMAIL', locale: string): { subject: string | null; body: string } | null {
  if (channel === 'SMS') {
    const body = tr(locale, `messageTemplates.sms.${kind}`);
    return body ? { subject: null, body } : null;
  }
  const body = tr(locale, `messageTemplates.email.${kind}.body`);
  return body ? { subject: tr(locale, `messageTemplates.email.${kind}.subject`) ?? '', body } : null;
}

/** Tarih metni (Türkiye saati): 16.12.2026 / 16/12/2026. */
export const dateText = (d: Date, locale: string) =>
  new Intl.DateTimeFormat(toLocale(locale) === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);
