/**
 * mobil-26 (3) — yarım parça talebi ekrandan çıkınca kaybolmasın: arıza başına telefonda saklanır
 * (`draft:partRequest:<arızaId>`; çıkış uyarısındaki "yarım form" sayımına da girer). Saf; testli.
 */
export type PartRequestDraft<Line, File> = { clientId: string; lines: Line[]; note: string; photos: File[] };

export const partRequestKey = (faultId: string) => `draft:partRequest:${faultId}`;

export function parsePartRequestDraft<Line, File>(raw: string | null | undefined, freshClientId: string): PartRequestDraft<Line, File> {
  const empty: PartRequestDraft<Line, File> = { clientId: freshClientId, lines: [], note: '', photos: [] };
  if (!raw) return empty;
  try {
    const d = JSON.parse(raw) as Partial<PartRequestDraft<Line, File>> | null;
    if (!d || typeof d !== 'object') return empty;
    return {
      clientId: typeof d.clientId === 'string' && d.clientId ? d.clientId : freshClientId,
      lines: Array.isArray(d.lines) ? d.lines : [],
      note: typeof d.note === 'string' ? d.note : '',
      photos: Array.isArray(d.photos) ? d.photos : [],
    };
  } catch {
    return empty;
  }
}

/** Boş taslak saklanmaz (null döner → kayıt silinir). */
export function serializePartRequestDraft<Line, File>(d: PartRequestDraft<Line, File>): string | null {
  return d.lines.length || d.note.trim() || d.photos.length ? JSON.stringify(d) : null;
}
