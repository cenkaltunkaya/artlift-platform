import { randomUUID } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { randomPhone } from './helpers';

/** 22.12.2026: duyuru, müşteri mesajı ve ödeme hatırlatması testlerinin ortak portal yardımcıları. */
export const H = { 'x-requested-with': 'artlift' };
export const PORTAL_PASS = 'Yonetici2026';
export const tagOf = () => `a${randomUUID().replace(/-/g, '').slice(0, 9)}`;

export async function mk(page: Page, url: string, data: object) {
  const r = await page.request.post(url, { headers: H, data });
  expect(r.status(), `${url}: ${await r.text()}`).toBeLessThan(300);
  return r.json();
}

/** Davet koduyla portal kullanıcısı (ofis onaylar). */
export async function portalUser(owner: Page, scopeType: 'BUILDING' | 'CUSTOMER', scopeId: string, roleKey: string, firstName: string, lastName: string) {
  const inv = await mk(owner, '/api/v1/invite-codes', { scopeType, scopeId, roleKey });
  const phone = randomPhone();
  const reg = await owner.request.post('/api/v1/public/portal/register', { headers: H, data: { code: inv.code, firstName, lastName, phone, password: PORTAL_PASS, kvkk: true } });
  expect(reg.status(), await reg.text()).toBe(201);
  const list = await (await owner.request.get(`/api/v1/customer-users?q=${phone.replace(/\D/g, '').slice(-7)}`, { headers: H })).json();
  expect((await owner.request.post(`/api/v1/portal/approvals/${list[0].id}/approve`, { headers: H, data: {} })).status()).toBeLessThan(300);
  return { phone, id: list[0].id as string };
}

/** Kişi telefon uygulamasına giriş yapmış gibi cihaz kaydı (uygulama kurulu). */
export async function installApp(owner: Page, phone: string) {
  const mh = { 'x-client': 'mobile', 'x-app-platform': 'android', 'x-app-version': '9.9.9', 'x-requested-with': 'artlift' };
  const login = await owner.request.post('/api/v1/auth/login', { headers: mh, data: { phone, password: PORTAL_PASS } });
  expect(login.status(), await login.text()).toBe(200);
  const token = (await login.json()).accessToken as string;
  const r = await owner.request.put(`/api/v1/mobile/devices/${randomUUID()}`, {
    headers: { ...mh, authorization: `Bearer ${token}` },
    data: { platform: 'ANDROID', appVersion: '9.9.9', osVersion: '14', model: 'Pixel', pushStatus: 'GRANTED', pushToken: `ExponentPushToken[${randomUUID()}]` },
  });
  expect(r.status(), await r.text()).toBe(200);
}

/** Portal kullanıcısı olarak web'de giriş (ayrı tarayıcı bağlamı). */
export async function portalPage(browser: Browser, phone: string, viewport?: { width: number; height: number }) {
  const ctx = await browser.newContext({ locale: 'tr-TR', ...(viewport ? { viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {}) });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Telefon numarası').fill(phone);
  await p.getByLabel('Şifre', { exact: true }).fill(PORTAL_PASS);
  await p.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(p).toHaveURL(/\/portal$/, { timeout: 15_000 });
  return { page: p, ctx };
}
