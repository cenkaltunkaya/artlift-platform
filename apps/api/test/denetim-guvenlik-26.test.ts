import type { INestApplication } from '@nestjs/common';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, guvenlik-26: kayıtta görünen ama diskte olmayan dosya istenirse yalnız o istek "dosya bulunamadı"
 * der; sunucu programı kapanmaz (önceden akışın "error" olayını dinleyen olmadığı için süreç çıkıyordu).
 */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let app: INestApplication;
let owner: Client;
const H = (c: Client) => ({ 'x-tenant': c.tenant, 'x-requested-with': 'artlift' });

beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app?.close();
});

describe('guvenlik-26: diskte olmayan dosya', () => {
  it('dosya diskten kaybolmuşsa istek 404 döner, program çalışmaya devam eder', async () => {
    const up = await owner.agent.post('/api/v1/me/photo').set(H(owner)).attach('file', JPEG, { filename: 'foto.jpg', contentType: 'image/jpeg' });
    expect(up.status).toBe(201);
    expect((await owner.agent.get(up.body.photoUrl).set(H(owner))).status).toBe(200);
    // Disk sorunu / yarım geri yükleme: kayıt duruyor, dosya yok.
    rmSync(process.env.STORAGE_DIR!, { recursive: true, force: true });
    const uncaught: unknown[] = [];
    const onErr = (e: unknown) => uncaught.push(e);
    process.on('uncaughtException', onErr);
    try {
      // Küçük önizleme istenirken de aynı (web-kod-21)
      expect((await owner.agent.get(`${up.body.photoUrl}&w=320`).set(H(owner))).status).toBe(404);
      const gone = await owner.agent.get(up.body.photoUrl).set(H(owner));
      expect(gone.status).toBe(404);
      expect(gone.body).toMatchObject({ code: 'FILE_MISSING', messageKey: 'errors.file_missing' });
      expect(gone.headers['content-type']).toMatch(/json/);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      process.off('uncaughtException', onErr);
    }
    expect(uncaught).toEqual([]);
    // Program ayakta: sonraki istek normal.
    expect((await owner.get('/me')).status).toBe(200);
  });
});
