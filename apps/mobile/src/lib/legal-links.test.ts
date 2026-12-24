import { describe, expect, it } from 'vitest';
import { legalLinks } from './legal-links';

describe('mobil-23 — gizlilik ve destek bağlantıları', () => {
  it('ayar boşsa web adresinin altındaki sayfalar', () => {
    expect(legalLinks({}, 'https://panel.example/')).toEqual({ privacy: 'https://panel.example/gizlilik', support: 'https://panel.example/destek' });
  });
  it('derleme ayarındaki adres önceliklidir', () => {
    expect(legalLinks({ privacy: 'https://example.com/gizlilik', support: ' https://example.com/destek ' }, 'https://panel.example')).toEqual({ privacy: 'https://example.com/gizlilik', support: 'https://example.com/destek' });
  });
  it('http(s) olmayan adres kabul edilmez', () => {
    expect(legalLinks({ privacy: 'javascript:alert(1)', support: 'mailto:x@example.com' }, 'https://panel.example').privacy).toBe('https://panel.example/gizlilik');
    expect(legalLinks({ support: 'mailto:x@example.com' }, 'https://panel.example').support).toBe('https://panel.example/destek');
  });
});
