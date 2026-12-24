import { describe, expect, it } from 'vitest';
import { parsePartRequestDraft, partRequestKey, serializePartRequestDraft } from './part-request-draft';

describe('mobil-26 (3) — yarım parça talebi saklanır', () => {
  it('saklanan taslak aynı kimlikle geri gelir (fotoğraflar aynı klasörde)', () => {
    const d = { clientId: 'c-1', lines: [{ name: 'Kapı kilidi', quantity: 1 }], note: 'acil', photos: [{ uri: 'file:///x.jpg' }] };
    const raw = serializePartRequestDraft(d);
    expect(raw).not.toBeNull();
    expect(parsePartRequestDraft(raw, 'yeni')).toEqual(d);
  });
  it('boş taslak saklanmaz', () => {
    expect(serializePartRequestDraft({ clientId: 'c', lines: [], note: '  ', photos: [] })).toBeNull();
  });
  it('bozuk ya da eksik kayıt boş taslağa döner', () => {
    expect(parsePartRequestDraft('{bozuk', 'yeni')).toEqual({ clientId: 'yeni', lines: [], note: '', photos: [] });
    expect(parsePartRequestDraft(null, 'yeni').clientId).toBe('yeni');
    expect(parsePartRequestDraft('{"note":5}', 'yeni')).toEqual({ clientId: 'yeni', lines: [], note: '', photos: [] });
  });
  it('anahtar arıza başınadır ve "draft:" ile başlar (çıkış uyarısı sayar)', () => {
    expect(partRequestKey('f1')).toBe('draft:partRequest:f1');
  });
});
