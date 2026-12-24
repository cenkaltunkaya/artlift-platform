import { describe, expect, it } from 'vitest';
import config from '../app.config';

/** Denetim 24.12.2026, guvenlik-27: çevrimdışı kopya Android'in otomatik yedeğine girmemeli. */
describe('uygulama ayarı', () => {
  it('Android otomatik yedeği kapalı', () => {
    const c = typeof config === 'function' ? (config as unknown as (a: { config: object }) => { android?: { allowBackup?: boolean } })({ config: {} }) : (config as unknown as { android?: { allowBackup?: boolean } });
    expect(c.android?.allowBackup).toBe(false);
  });
});
