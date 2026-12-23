import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUICK_MAX_PAGES, QUICK_MAX_SECTIONS, QUICK_PAGE_KEYS } from '@artlift/shared';
import { createStaff, loginAs, OWNER, resetData, startApp, STRONG, type Client } from './helpers.js';

/** Cenk 23.12.2026: Hızlı oluştur menüsünün kişisel düzeni (aç/kapat, kişisel başlık, sıra) hesaba kaydedilir. */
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

const menu = {
  sections: [
    { id: 'c-sik', title: 'Sık kullanılanlar', items: [{ key: 'quote-REPAIR' }, { key: 'fault' }] },
    { id: 'main', items: [{ key: 'customer', off: true }, { key: 'payment' }] },
    { id: 'quotes', title: 'Teklifler', items: [{ key: 'quote-MAINTENANCE' }] },
  ],
};

describe('Hızlı menü tercihi', () => {
  it('kaydedilir, /me ile döner (başka oturumda da aynı); null varsayılana döner', async () => {
    const saved = await owner.put('/me/quick-menu', { menu });
    expect(saved.status).toBe(200);
    expect(saved.body.quickMenu.sections[0]).toMatchObject({ id: 'c-sik', title: 'Sık kullanılanlar' });

    // Başka cihaz: yeni giriş aynı düzeni alır.
    const other = await loginAs(app, OWNER.phone, STRONG);
    const me = (await other.get('/me')).body;
    expect(me.user.quickMenu.sections.map((s: { id: string }) => s.id)).toEqual(['c-sik', 'main', 'quotes']);
    expect(me.user.quickMenu.sections[1].items[0]).toEqual({ key: 'customer', off: true });

    const reset = await owner.put('/me/quick-menu', { menu: null });
    expect(reset.status).toBe(200);
    expect((await owner.get('/me')).body.user.quickMenu).toBeNull();
  });

  it('bilinmeyen madde, yinelenen madde/başlık, adsız kişisel başlık ve çok fazla başlık reddedilir', async () => {
    const bad = async (m: unknown) => {
      const r = await owner.put('/me/quick-menu', { menu: m });
      expect(r.status, JSON.stringify(r.body)).toBe(422);
      return r.body;
    };
    const unknown = await bad({ sections: [{ id: 'main', items: [{ key: 'delete-everything' }] }] });
    expect(JSON.stringify(unknown)).toContain('errors.quick_menu_unknown_item');
    await bad({ sections: [{ id: 'main', items: [{ key: 'fault' }] }, { id: 'c-a', title: 'A', items: [{ key: 'fault' }] }] });
    await bad({ sections: [{ id: 'main', items: [] }, { id: 'main', items: [] }] });
    await bad({ sections: [{ id: 'c-a', title: '  ', items: [] }] });
    await bad({ sections: [{ id: 'Hack<script>', title: 'X', items: [] }] });
    await bad({ sections: [{ id: 'c-a', title: 'x'.repeat(41), items: [] }] });
    await bad({ sections: Array.from({ length: QUICK_MAX_SECTIONS + 1 }, (_, i) => ({ id: `c-s${i}`, title: `B${i}`, items: [] })) });
    expect((await owner.get('/me')).body.user.quickMenu).toBeNull();
  });

  it('her kişi yalnız kendi düzenini görür ve değiştirir', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 01');
    expect((await tech.client.put('/me/quick-menu', { menu: { sections: [{ id: 'personal', items: [{ key: 'expense' }, { key: 'leave' }] }] } })).status).toBe(200);
    expect((await owner.get('/me')).body.user.quickMenu).toBeNull();
    expect((await tech.client.get('/me')).body.user.quickMenu.sections[0].items[0].key).toBe('expense');
  });

  it('programdaki sayfa (p:anahtar) eklenir ve kaydedilir; bilinmeyen sayfa, adres ve betik reddedilir', async () => {
    const withPages = { sections: [{ id: 'main', items: [{ key: 'p:cheques' }, { key: 'fault' }, { key: 'p:newUser', off: true }] }] };
    const saved = await owner.put('/me/quick-menu', { menu: withPages });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await owner.get('/me')).body.user.quickMenu.sections[0].items).toEqual([{ key: 'p:cheques' }, { key: 'fault' }, { key: 'p:newUser', off: true }]);

    for (const key of ['p:yok', 'p:/account/cheques', 'p:https://kotu.example', 'p:javascript:alert(1)', 'p:<img src=x onerror=alert(1)>', 'p:portalHome', 'https://kotu.example']) {
      const r = await owner.put('/me/quick-menu', { menu: { sections: [{ id: 'main', items: [{ key }] }] } });
      expect(r.status, key).toBe(422);
      expect(JSON.stringify(r.body)).toContain('errors.quick_menu_unknown_item');
    }
    // Madde nesnesine adres eklenemez (fazla alan atılır; kayıtta yalnız anahtar durur).
    const extra = await owner.put('/me/quick-menu', { menu: { sections: [{ id: 'main', items: [{ key: 'p:cheques', href: 'https://kotu.example' }] }] } });
    expect(extra.status).toBe(200);
    expect(JSON.stringify(extra.body)).not.toContain('kotu.example');

    const tooMany = QUICK_PAGE_KEYS.slice(0, QUICK_MAX_PAGES + 1).map((k) => ({ key: `p:${k}` }));
    const r = await owner.put('/me/quick-menu', { menu: { sections: [{ id: 'main', items: tooMany }] } });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).toContain('errors.quick_menu_too_many_pages');
    await owner.put('/me/quick-menu', { menu: null });
  });

  it('izni olmayan sayfayı menüye eklemek o sayfanın verisini açmaz (teknisyen Çekler’i göremez)', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 620 00 02');
    const saved = await tech.client.put('/me/quick-menu', { menu: { sections: [{ id: 'main', items: [{ key: 'p:cheques' }, { key: 'p:staffCards' }] }] } });
    expect(saved.status).toBe(200);
    expect((await tech.client.get('/cheques')).status).toBe(403);
    expect((await tech.client.get('/staff')).status).toBe(403);
  });
});
