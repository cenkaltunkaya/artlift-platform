/**
 * Content-Disposition başlığından dosya adı. Sunucu ASCII dışı adı (ş, ı, ğ...) RFC 6266/5987 `filename*` ile
 * (UTF-8, yüzde kodlu), ASCII karşılığını `filename` ile gönderir; önce `filename*` okunur. Bulunamazsa `fallback`.
 */
export function fileNameFromDisposition(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (star) {
    const v = star[1]!.trim().replace(/^"(.*)"$/, '$1');
    const m = /^([\w-]+)'[^']*'(.*)$/.exec(v);
    try {
      const name = m ? decodeURIComponent(m[2]!) : decodeURIComponent(v);
      if (name) return safeName(name, fallback);
    } catch {
      // Bozuk kodlama: düz `filename`'e düş.
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  if (plain) {
    const raw = (plain[2] ?? plain[1] ?? '').trim();
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      // Yüzde kodlu değil: olduğu gibi.
    }
    if (name) return safeName(name, fallback);
  }
  return fallback;
}

/** Dosya adında klasör ayırıcı ve denetim karakteri bırakmaz. */
function safeName(name: string, fallback: string) {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[\\/\u0000-\u001f]/g, '_').trim();
  return s || fallback;
}
