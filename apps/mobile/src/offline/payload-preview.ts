/**
 * mobil-10: ofise iletilemeyen kaydın içinden teknisyenin YAZDIĞI metinler (not, açıklama, gerekçe). Ekranda gösterilir ki
 * kayıt kaldırılmadan önce ofise telefonla aktarılabilsin. Yalnız bilinen metin alanları; kimlik/konum gösterilmez.
 */
const TEXT_KEYS = ['note', 'description', 'text', 'reason', 'signerName', 'payerName', 'amount', 'signatureMissingReason', 'receiverName'];

export function payloadTexts(body: unknown, max = 4): string[] {
  if (!body || typeof body !== 'object') return [];
  const out: string[] = [];
  const b = body as Record<string, unknown>;
  for (const k of TEXT_KEYS) {
    const v = b[k];
    if (typeof v === 'string' && v.trim()) out.push(v.trim().slice(0, 300));
  }
  const lines = [b.parts, b.lines].find(Array.isArray) as { name?: unknown; quantity?: unknown }[] | undefined;
  for (const l of lines ?? []) if (l && typeof l.name === 'string' && l.name.trim()) out.push(`${l.name.trim()}${typeof l.quantity === 'number' ? ` × ${l.quantity}` : ''}`);
  return out.slice(0, max);
}
