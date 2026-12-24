import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/** Denetim 24.12.2026, müşteri portalı maddeleri (ekran-portal-*): API tarafı. */
let app: INestApplication;
let owner: Client;
const anon = (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('x-tenant', 'artlift');

beforeAll(async () => {
  await resetData();
  app = await startApp();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
});
afterAll(async () => {
  await app.close();
});

describe('ekran-portal-03: bozuk form bağlantısı', () => {
  it('eksik kopyalanmış /f/ bağlantısı ham hata yerine belge sayfasına yönlenir', async () => {
    for (const bad of ['bozukbaglanti', 'x', 'abc.def']) {
      const r = await anon(`/public/forms/${bad}`);
      expect(r.status, bad).toBe(302);
      expect(r.headers.location).toBe('/belge/gecersiz');
    }
    // Belge sayfasının veri ucu aynı anahtar için "bulunamadı" der (sayfa bunu düzgün ekranla gösterir).
    expect((await anon('/public/forms/gecersiz/view')).status).toBe(404);
  });
});
