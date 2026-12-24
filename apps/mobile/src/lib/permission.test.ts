import { afterEach, describe, expect, it, vi } from 'vitest';
import { notePermission, permissionDenied, permissionStep, setPermissionDeniedHandler } from './permission';

afterEach(() => {
  setPermissionDeniedHandler(null);
  notePermission('camera', false);
  notePermission('location', false);
});

describe('izin reddi kalıbı (mobil-11)', () => {
  it('izin verildiyse devam; sorulabiliyorsa sor; kalıcı reddedildiyse Ayarlar', () => {
    expect(permissionStep({ granted: true })).toBe('GRANTED');
    expect(permissionStep({ status: 'granted' })).toBe('GRANTED');
    expect(permissionStep(null)).toBe('ASK');
    expect(permissionStep({ granted: false, canAskAgain: true })).toBe('ASK');
    expect(permissionStep({ granted: false, canAskAgain: false })).toBe('SETTINGS');
  });
  it('kullanıcı düğmeye bastıysa ve izin yoksa mesaj gösterilir (sessiz kalmaz)', () => {
    const h = vi.fn();
    setPermissionDeniedHandler(h);
    notePermission('camera', true, true);
    expect(h).toHaveBeenCalledWith('camera');
    expect(permissionDenied('camera')).toBe(true);
  });
  it('arka plandaki konum denemesi mesaj açmaz ama durum hatırlanır; izin gelince temizlenir', () => {
    const h = vi.fn();
    setPermissionDeniedHandler(h);
    notePermission('location', true);
    expect(h).not.toHaveBeenCalled();
    expect(permissionDenied('location')).toBe(true);
    notePermission('location', false);
    expect(permissionDenied('location')).toBe(false);
  });
});
