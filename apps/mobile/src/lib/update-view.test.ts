import { describe, expect, it } from 'vitest';
import { updateView } from './update-view';

describe('mobil-20 — güncelleme ekranı', () => {
  it('isteğe bağlı güncelleme: ayrı metin, "Sonra" var, en düşük sürüm satırı yok', () => {
    const v = updateView({ required: null, optionalStoreUrl: 'https://apps.example/app', signedIn: true, side: 'field' });
    expect(v).toEqual({ mode: 'optional', storeUrl: 'https://apps.example/app', canLater: true, showMinVersion: false, showOutbox: true });
  });
  it('zorunlu güncelleme: "Sonra" yok, en düşük sürüm görünür', () => {
    const v = updateView({ required: { minVersion: '1.2.0', storeUrl: 'market://details?id=x' }, signedIn: true, side: 'field' });
    expect(v.mode).toBe('required');
    expect(v.canLater).toBe(false);
    expect(v.showMinVersion).toBe(true);
    expect(v.storeUrl).toBe('market://details?id=x');
  });
  it('mağaza adresi boşsa düğme çıkmaz (ekran "mağazada aratın" yazısını gösterir); geçersiz adres açılmaz', () => {
    expect(updateView({ required: { minVersion: '1.2.0', storeUrl: '' }, signedIn: false, side: null }).storeUrl).toBeNull();
    expect(updateView({ required: null, optionalStoreUrl: 'javascript:alert(1)', signedIn: false, side: null }).storeUrl).toBeNull();
  });
  it('zorunlu yanıtta adres yoksa açılıştaki ayardan gelen adres kullanılır', () => {
    expect(updateView({ required: { minVersion: '2.0.0', storeUrl: '' }, optionalStoreUrl: 'https://apps.example/app', signedIn: true, side: 'office' }).storeUrl).toBe('https://apps.example/app');
  });
  it('bekleyen gönderimler düğmesi müşteriye ve ofise görünmez', () => {
    expect(updateView({ required: null, signedIn: true, side: 'portal' }).showOutbox).toBe(false);
    expect(updateView({ required: null, signedIn: true, side: 'office' }).showOutbox).toBe(false);
    expect(updateView({ required: null, signedIn: false, side: 'field' }).showOutbox).toBe(false);
  });
});
