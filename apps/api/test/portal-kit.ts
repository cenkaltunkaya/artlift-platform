import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { client, type Client } from './helpers.js';

/**
 * 22.12.2026 (ödeme hatırlatması uygulama bildirimi, duyurular, müşteri mesajları): portal kullanıcısı ve telefon
 * uygulaması oturumu açan ortak test yardımcıları.
 */
export const PORTAL_PASS = 'Portal2026x';
export const APP_VERSION = '1.3.0';

/** Uygulama gibi istek atan istemci (X-Client: mobile, sürüm başlığı, Bearer token). */
export function mobileClient(app: INestApplication, token: string, tenant = 'artlift') {
  const h: Record<string, string> = { 'x-tenant': tenant, 'x-client': 'mobile', 'x-app-platform': 'android', 'x-app-version': APP_VERSION, authorization: `Bearer ${token}` };
  const s = () => request(app.getHttpServer());
  return {
    get: (url: string) => s().get(`/api/v1${url}`).set(h),
    post: (url: string, body: object = {}) => s().post(`/api/v1${url}`).set(h).send(body),
    put: (url: string, body: object) => s().put(`/api/v1${url}`).set(h).send(body),
  };
}
export type MobileClient = ReturnType<typeof mobileClient>;

export async function mobileLogin(app: INestApplication, phone: string, password: string, tenant = 'artlift') {
  const r = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set({ 'x-tenant': tenant, 'x-client': 'mobile', 'x-app-platform': 'android', 'x-app-version': APP_VERSION, 'x-requested-with': 'artlift' })
    .send({ phone, password });
  if (r.status !== 200) throw new Error(`Uygulama girişi başarısız: ${r.status} ${JSON.stringify(r.body)}`);
  return mobileClient(app, r.body.accessToken as string, tenant);
}

/** Uygulama cihaz kaydı. `push: false` → bildirim izni verilmemiş (uygulama kurulu, telefon bildirimi kapalı). */
export async function registerDevice(m: MobileClient, push = true) {
  const id = randomUUID();
  const r = await m.put(`/mobile/devices/${id}`, {
    platform: 'ANDROID',
    appVersion: APP_VERSION,
    osVersion: '14',
    model: 'Pixel',
    pushStatus: push ? 'GRANTED' : 'DENIED',
    ...(push ? { pushToken: `ExponentPushToken[${randomUUID()}]` } : {}),
  });
  if (r.status !== 200) throw new Error(`Cihaz kaydı başarısız: ${JSON.stringify(r.body)}`);
  return id;
}

/** Davet koduyla portal kullanıcısı açar, ofis onaylar, web oturumu döner. */
export async function portalUser(app: INestApplication, owner: Client, scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: 'building_manager' | 'building_staff' | 'resident', phone: string, firstName = 'Portal') {
  const inv = await owner.post('/invite-codes', { scopeType, scopeId, roleKey });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.body));
  const r = await client(app, owner.tenant).post('/public/portal/register', { code: inv.body.code, firstName, lastName: roleKey, phone, password: PORTAL_PASS, kvkk: true });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const list = await owner.get(`/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`);
  const id = list.body[0].id as string;
  const ok = await owner.post(`/portal/approvals/${id}/approve`);
  if (ok.status !== 201) throw new Error(JSON.stringify(ok.body));
  const web = client(app, owner.tenant);
  const login = await web.post('/auth/login', { phone, password: PORTAL_PASS });
  if (login.status !== 200) throw new Error(JSON.stringify(login.body));
  return { id, web, phone };
}
