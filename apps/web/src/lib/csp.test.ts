import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp';

// Denetim test-26: içerik güvenlik politikasının kuralları (docs/02 §11). Tarayıcıdaki etkisi e2e/csp.spec.ts'te sınanır.
const directives = (csp: string) => Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0]!, d.split(' ').slice(1)]));

describe('buildCsp', () => {
  it('canlıda betik yalnız tek kullanımlık anahtarla çalışır; unsafe-inline ve unsafe-eval yok', () => {
    const d = directives(buildCsp({ nonce: 'abc123' }));
    expect(d['script-src']).toContain("'nonce-abc123'");
    expect(d['script-src']).toContain("'strict-dynamic'");
    expect(d['script-src']).not.toContain("'unsafe-inline'");
    expect(d['script-src']).not.toContain("'unsafe-eval'");
    expect(d['script-src-attr']).toEqual(["'none'"]);
    expect(d['frame-ancestors']).toEqual(["'self'"]);
    expect(d['base-uri']).toEqual(["'self'"]);
    expect(d['form-action']).toEqual(["'self'"]);
    expect(d['default-src']).toEqual(["'self'"]);
  });

  it('harita anahtarı yokken hiçbir dış adres izinli değildir', () => {
    expect(buildCsp({ nonce: 'n' })).not.toMatch(/https?:\/\//);
  });

  it('harita açıkken yalnız Google adresleri eklenir; geliştirmede unsafe-eval yalnız dev/harita için', () => {
    const maps = buildCsp({ nonce: 'n', maps: true });
    const hosts = [...maps.matchAll(/https:\/\/[^\s;]+/g)].map((m) => m[0]);
    expect(hosts.length).toBeGreaterThan(5);
    for (const h of hosts) expect(h).toMatch(/\.(googleapis|gstatic|google|googleusercontent)\.com$/);
    expect(directives(maps)['script-src']).toContain("'unsafe-eval'");
    expect(directives(buildCsp({ nonce: 'n', dev: true }))['script-src']).toContain("'unsafe-eval'");
  });

  it('her istekte anahtar değişince politika da değişir', () => {
    expect(buildCsp({ nonce: 'a' })).not.toBe(buildCsp({ nonce: 'b' }));
  });
});
