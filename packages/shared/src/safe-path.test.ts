import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-path.js';

describe('safeNextPath (açık yönlendirme koruması)', () => {
  it('sitenin içindeki yolu olduğu gibi bırakır', () => {
    expect(safeNextPath('/faults?status=OPEN#x')).toBe('/faults?status=OPEN#x');
    expect(safeNextPath('/portal')).toBe('/portal');
  });
  it('başka siteye giden her biçim ana sayfaya döner', () => {
    for (const bad of ['//kotu.site', '/\\kotu.site', '\\\\kotu.site', 'https://kotu.site', 'javascript:alert(1)', '/\tkotu', '/\n/kotu.site', '', null, undefined]) {
      expect(safeNextPath(bad as string | null | undefined)).toBe('/');
    }
  });
});
