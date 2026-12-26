import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MENU_FAVORITES_MAX, QUICK_PAGE_KEYS } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/** Cenk 26.12.2026: telefon menüsündeki "Sık kullandıklarım" kişiye özeldir ve hesaba kaydedilir. */
let app: INestApplication;
let owner: Client;
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});
const favorites = async (c: Client) => (await c.get('/me')).body.user.menuFavorites;

describe('Sık kullandıklarım', () => {
  it('sırasıyla kaydedilir, başka cihazda da aynıdır; boş liste ve başlangıca dönüş ayrıdır', async () => {
    expect(await favorites(owner)).toBeNull();
    const r = await owner.put('/me/menu-favorites', { favorites: ['cheques', 'faults', 'newContract'] });
    expect(r.status).toBe(200);
    expect(r.body.menuFavorites).toEqual(['cheques', 'faults', 'newContract']);
    expect(await favorites(await loginAs(app, OWNER.phone, STRONG))).toEqual(['cheques', 'faults', 'newContract']);
    await owner.put('/me/menu-favorites', { favorites: [] });
    expect(await favorites(owner)).toEqual([]);
    await owner.put('/me/menu-favorites', { favorites: null });
    expect(await favorites(owner)).toBeNull();
  });

  it('bilinmeyen sayfa, adres, yineleme ve sınırdan fazlası reddedilir', async () => {
    for (const bad of [['delete-everything'], ['https://example.com'], ['/faults'], ['faults', 'faults'], QUICK_PAGE_KEYS.slice(0, MENU_FAVORITES_MAX + 1), 'faults'])
      expect((await owner.put('/me/menu-favorites', { favorites: bad })).status, JSON.stringify(bad)).toBe(422);
    expect(await favorites(owner)).toBeNull();
  });

  it('her kişi yalnız kendi listesini değiştirir; listeye eklemek yetki vermez', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 11');
    expect((await tech.client.put('/me/menu-favorites', { favorites: ['fieldFaults'] })).status).toBe(200);
    expect(await favorites(tech.client)).toEqual(['fieldFaults']);
    expect(await favorites(owner)).toBeNull();
    // Teknisyen Çekler'i listesine yazsa da verisini göremez.
    expect((await tech.client.put('/me/menu-favorites', { favorites: ['cheques'] })).status).toBe(200);
    expect((await tech.client.get('/cheques')).status).toBe(403);
  });
});
