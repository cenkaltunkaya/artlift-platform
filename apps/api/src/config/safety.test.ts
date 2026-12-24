import { describe, expect, it } from 'vitest';
import { productionSafetyProblems, throttleDisabled } from './safety.js';

/** Denetim 24.12.2026, guvenlik-28: canlıda tehlikeli ayarlar. */
describe('guvenlik-28: canlı güvenlik ayarları', () => {
  const ok = { NODE_ENV: 'production', COOKIE_SECURE: true, SMS_PROVIDER: 'verimor' };

  it('doğru kurulmuş canlıda sorun yok', () => {
    expect(productionSafetyProblems(ok, {})).toEqual([]);
  });

  it('canlıda sahte SMS, kapalı/gevşek hız sınırı ve güvensiz çerez sorun olarak listelenir', () => {
    expect(productionSafetyProblems({ ...ok, SMS_PROVIDER: 'console', COOKIE_SECURE: false }, { THROTTLE_DISABLED: 'true', THROTTLE_MULTIPLIER: '20' })).toEqual([
      'sms_console',
      'throttle_disabled',
      'throttle_multiplier',
      'cookie_insecure',
    ]);
  });

  it('geliştirme ve testte aynı ayarlar sorun sayılmaz', () => {
    expect(productionSafetyProblems({ NODE_ENV: 'test', COOKIE_SECURE: false, SMS_PROVIDER: 'console' }, { THROTTLE_DISABLED: 'true' })).toEqual([]);
  });

  it('hız sınırı yalnız canlı dışında kapatılabilir', () => {
    expect(throttleDisabled({ THROTTLE_DISABLED: 'true', NODE_ENV: 'test' })).toBe(true);
    expect(throttleDisabled({ THROTTLE_DISABLED: 'true', NODE_ENV: 'production' })).toBe(false);
    expect(throttleDisabled({ NODE_ENV: 'test' })).toBe(false);
  });
});
