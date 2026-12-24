import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PUBLIC, PERMISSIONS } from '../src/common/request.js';
import { client, createStaff, loginAs, OWNER, resetData, startApp, type Client } from './helpers.js';

/**
 * Denetim 24.12.2026, test-16: yetki taraması yalnız müşteri rolleri için vardı (privacy.test.ts). Aynı tarama burada
 * üç durum için daha koşar; yeni eklenen her adres kendiliğinden kapsanır:
 *  (1) Girişsiz kişi: herkese açık işaretli olmayan her adres 401 döner; herkese açık adresler bilinen alanlardadır.
 *  (2) Teknisyen: izin etiketi taşıyan ve teknisyenin o izni olmayan her adres 403 döner.
 *  (3) Hiç izni olmayan personel: kişisel ortak adresler dışında hiçbir adresten başarılı (2xx) yanıt alamaz.
 * Adresler gövdesiz ve geçersiz kimlikle çağrılır: yetki denetimi doğrulamadan önce çalıştığı için ret 401/403'tür.
 */
const U = '00000000-0000-4000-8000-000000000000';
const REQUEST_METHODS = ['get', 'post', 'put', 'delete', 'patch'] as const;

type Route = { method: string; path: string; isPublic: boolean; permissions: string[] };

let app: INestApplication;
let owner: Client;
let all: Route[];
beforeAll(async () => {
  app = await startApp();
  await resetData();
  owner = await loginAs(app, OWNER.phone, OWNER.password);
  all = routes();
}, 120_000);
afterAll(async () => {
  await app.close();
});

const join = (...parts: string[]) => `/${parts.flatMap((p) => p.split('/')).filter(Boolean).join('/')}`;

/** Uygulamadaki tüm adresler; her biri için "herkese açık mı" ve istediği izinler (denetleyici + yöntem etiketleri). */
function routes(): Route[] {
  const reflector = app.get(Reflector);
  const out: Route[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as (new (...a: never[]) => object) | null;
      if (!cls?.prototype) continue;
      const bases = [Reflect.getMetadata(PATH_METADATA, cls) ?? ''].flat() as string[];
      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        const handler = (cls.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
        if (verb === undefined) continue;
        const paths = [Reflect.getMetadata(PATH_METADATA, handler) ?? ''].flat() as string[];
        const isPublic = Boolean(reflector.getAllAndOverride<boolean>(IS_PUBLIC, [handler, cls]));
        const permissions = reflector.getAllAndOverride<string[]>(PERMISSIONS, [handler, cls]) ?? [];
        const method = REQUEST_METHODS[verb];
        if (!method) continue;
        for (const b of bases) for (const p of paths) out.push({ method, path: join('api/v1', b, p), isPublic, permissions });
      }
    }
  }
  return out;
}

function call(c: Client, r: Route) {
  const path = r.path.replace('/api/v1', '').replace(/:[A-Za-z]+/g, U);
  switch (r.method) {
    case 'get':
      return c.get(path);
    case 'post':
      return c.post(path);
    case 'put':
      return c.put(path, {});
    case 'patch':
      return c.patch(path, {});
    default:
      return c.del(path);
  }
}

describe('test-16 Yetki taraması: tüm adresler', () => {
  it('tarama uygulamanın gerçek adres listesiyle aynı adresleri görür (hiçbir adres taramanın dışında kalmaz)', () => {
    const inst = app.getHttpAdapter().getInstance();
    const stack = (inst.router ?? inst._router).stack as { route?: { path: string; methods: Record<string, boolean> } }[];
    const live = new Set<string>();
    for (const l of stack) if (l.route?.path.startsWith('/api/v1/')) for (const m of Object.keys(l.route.methods)) live.add(`${m} ${l.route.path}`);
    const mine = new Set(all.map((r) => `${r.method} ${r.path}`));
    expect([...live].filter((x) => !mine.has(x))).toEqual([]);
    expect(all.length).toBeGreaterThan(500);
  });

  it('(1) girişsiz kişi: herkese açık olmayan her adres 401 döner', async () => {
    const anon = client(app);
    const open: string[] = [];
    for (const r of all.filter((x) => !x.isPublic)) {
      const res = await call(anon, r);
      if (res.status !== 401) open.push(`${res.status} ${r.method.toUpperCase()} ${r.path}`);
    }
    expect(open).toEqual([]);
  }, 180_000);

  it('(1) herkese açık adresler yalnız bilinen alanlardadır (giriş, sağlık, herkese açık sayfalar, dış servis bildirimleri)', () => {
    const PUBLIC_AREAS = /^\/api\/v1\/(auth\/|public\/|health$)/;
    const outside = all.filter((r) => r.isPublic && !PUBLIC_AREAS.test(r.path)).map((r) => `${r.method.toUpperCase()} ${r.path}`);
    expect(outside).toEqual([]);
    // Herkese açık adres izin etiketi taşımaz (etiket girişsiz istekte zaten işlemez; yanıltıcı olur).
    expect(all.filter((r) => r.isPublic && r.permissions.length).map((r) => r.path)).toEqual([]);
  });

  it('(2) teknisyen: izin listesinde olmayan izni isteyen her adres 403 döner', async () => {
    const tech = await createStaff(app, owner, 'Teknisyen', '0533 111 11 11');
    const mine = new Set((await tech.client.get('/me')).body.permissions as string[]);
    expect(mine.size).toBeGreaterThan(5);
    const closed = all.filter((r) => !r.isPublic && r.permissions.some((p) => !mine.has(p)));
    expect(closed.length).toBeGreaterThan(250);
    const open: string[] = [];
    for (const r of closed) {
      const res = await call(tech.client, r);
      if (res.status !== 403) open.push(`${res.status} ${r.method.toUpperCase()} ${r.path}`);
    }
    expect(open).toEqual([]);
    // Teknisyenin kendi işi açık kalır.
    for (const url of ['/me', '/faults/mine', '/maintenance/mine', '/notifications']) expect((await tech.client.get(url)).status, url).toBe(200);
  }, 180_000);

  it('(3) hiç izni olmayan personel: kişisel ortak adresler dışında hiçbir adresten başarılı yanıt alamaz', async () => {
    const role = await owner.post('/roles', { name: 'İzinsiz', side: 'COMPANY', permissions: [] });
    expect(role.status).toBe(201);
    const nobody = await createStaff(app, owner, 'İzinsiz', '0533 999 99 99');
    expect((await nobody.client.get('/me')).body.permissions).toEqual([]);
    const ok: string[] = [];
    // Oturumu kapatan/şifreyi değiştiren adresler en sona: taramanın kendisini bozmasın.
    const order = [...all.filter((x) => !x.isPublic)].sort((a, b) => Number(SELF_DESTRUCT.test(a.path)) - Number(SELF_DESTRUCT.test(b.path)));
    for (const r of order) {
      if (SELF_DESTRUCT.test(r.path) && r.method !== 'get') continue;
      const res = await call(nobody.client, r);
      if (res.status >= 200 && res.status < 300 && !PERSONAL.test(`${r.method} ${r.path}`)) ok.push(`${res.status} ${r.method.toUpperCase()} ${r.path}`);
      // İzin etiketli adres izinsiz kişiye her zaman 403'tür.
      if (r.permissions.length && res.status !== 403) ok.push(`etiketli ama ${res.status}: ${r.method.toUpperCase()} ${r.path}`);
    }
    expect(ok).toEqual([]);
  }, 180_000);
});

/** Oturumu sonlandıran ya da hesabı değiştiren adresler (yazma çağrıları taramada atlanır; okuma çağrıları taranır). */
const SELF_DESTRUCT = /^\/api\/v1\/(me\/(password|sessions|sessions\/:id|delete-account|2fa\/.*)|auth\/.*)$/;
/** Her personelin (izni olmasa da) kullanabildiği kişisel ortak adresler. Buraya iş verisi dönen adres EKLENMEZ. */
const PERSONAL = /^(get|patch) \/api\/v1\/me$|^delete \/api\/v1\/me\/photo$|^get \/api\/v1\/me\/(notification-preferences|push|sessions|delete-account)$|^(get|post) \/api\/v1\/notifications(\/:id\/read|\/read-all)?$|^post \/api\/v1\/mobile\/devices\/:installationId\/unregister$/;
