import { request, type APIRequestContext } from '@playwright/test';

/** test-07 — deneme verisi: her şey gerçek API ile açılır (veritabanına elle yazılmaz). */
export const STRONG = 'Artlift2026';
const OWNER = '+905000000000';
const SEED = process.env.E2E_OWNER_PASSWORD ?? 'Degistir123';
const HERE = { latitude: 40.2219, longitude: 28.9667 };
export const newPhone = () => `+90539${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const today = (n = 0) => new Date(Date.now() + 3 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

export class Api {
  private constructor(private readonly ctx: APIRequestContext) {}
  static async open(baseURL: string) {
    return new Api(await request.newContext({ baseURL, extraHTTPHeaders: { 'x-tenant': 'artlift', 'x-requested-with': 'artlift' } }));
  }
  async call<T = any>(method: string, path: string, data?: unknown): Promise<T> {
    const r = await this.ctx.fetch(`/api/v1${path}`, { method, data: data as object });
    if (!r.ok()) throw new Error(`${method} ${path} → ${r.status()} ${await r.text()}`);
    const text = await r.text();
    return (text ? JSON.parse(text) : null) as T;
  }
  get = <T = any>(p: string) => this.call<T>('GET', p);
  post = <T = any>(p: string, d: unknown = {}) => this.call<T>('POST', p, d);
  put = <T = any>(p: string, d: unknown) => this.call<T>('PUT', p, d);
  patch = <T = any>(p: string, d: unknown) => this.call<T>('PATCH', p, d);

  /** Giriş; ilk girişte zorunlu şifre değişimini de yapar. */
  async login(phone: string, password: string) {
    const r = await this.post('/auth/login', { phone, password });
    if (r.mustChangePassword) await this.post('/me/password', { currentPassword: password, newPassword: STRONG });
  }
  dispose() {
    return this.ctx.dispose();
  }
}

export async function buildWorld(baseURL: string) {
  const owner = await Api.open(baseURL);
  await owner.login(OWNER, STRONG).catch(() => owner.login(OWNER, SEED));
  const roles = await owner.get<{ id: string; name: string }[]>('/roles');
  const tag = String(Date.now()).slice(-6);

  const techPhone = newPhone();
  const u = await owner.post('/users', { firstName: 'Deneme', lastName: `Teknisyen ${tag}`, phone: techPhone, roleAssignments: [{ roleId: roles.find((r) => r.name === 'Teknisyen')!.id }] });
  const tech = await Api.open(baseURL);
  await tech.login(techPhone, u.tempPassword);

  const c = await owner.post('/customers', { name: `Duman Sitesi ${tag}`, phone: newPhone() });
  const b = await owner.post('/buildings', { customerId: c.id, name: `Duman Blok ${tag}`, managerName: 'Ceren', managerPhone: newPhone(), ...HERE });
  let e = await owner.post('/elevators', { buildingId: b.id, name: 'Yolcu', driveType: 'TRACTION_MR' });
  e = await owner.patch(`/elevators/${e.id}`, { version: e.version, maintenanceTechnicianId: u.user.id, faultTechnicianId: u.user.id });

  // Konum ve QR zorunluluğu tarayıcıda denenemez (kamera/GPS yok): bu testin ortamında kapatılır.
  const cfg = await owner.get('/settings/maintenance');
  await owner.put('/settings/maintenance', { ...cfg, locationRequired: false, qrRequired: false });

  // Montaj işi: teklif onayıyla kendiliğinden açılır, teknisyen sorumlu olur; son muayene formu başlatılır.
  const q = await owner.post('/quotes', { type: 'INSTALLATION', customerId: c.id, buildingId: b.id, title: 'Duman montajı', lines: [{ name: 'Montaj', unitPrice: '750000' }], customerTasks: [{ templateId: 'mt-1' }] });
  await owner.post(`/quotes/${q.id}/send`);
  await owner.post(`/quotes/${q.id}/decision`, { decision: 'APPROVED', channel: 'EMAIL' });
  const list = await owner.get<{ items: { id: string; quote: { id: string } | null }[] }>('/work-orders');
  const woId = list.items.find((w) => w.quote?.id === q.id)!.id;
  const w = await owner.get(`/work-orders/${woId}`);
  await owner.put(`/work-orders/${woId}/plan`, { responsibleId: u.user.id, helperIds: [], plannedStart: today(), plannedEnd: today(5), version: w.version });
  await tech.post(`/work-orders/${woId}/inspection/start`, { driveType: 'HYDRAULIC' });

  // Müşteri tarafı: bina yöneticisi davet koduyla kaydolur ve onaylanır; bir sakin de onay bekler; cevap bekleyen teklif var.
  const register = async (roleKey: string, lastName: string) => {
    const phone = newPhone();
    const inv = await owner.post('/invite-codes', { scopeType: 'BUILDING', scopeId: b.id, roleKey });
    await owner.post('/public/portal/register', { code: inv.code, firstName: 'Portal', lastName, phone, password: STRONG, kvkk: true });
    return phone;
  };
  const managerPhone = await register('building_manager', 'Yönetici');
  const [m] = await owner.get<{ id: string }[]>(`/customer-users?q=${managerPhone.slice(-7)}`);
  await owner.post(`/portal/approvals/${m!.id}/approve`);
  await register('resident', 'Sakin');
  const pq = await owner.post('/quotes', { type: 'REPAIR', customerId: c.id, buildingId: b.id, title: 'Kapı motoru değişimi', lines: [{ name: 'Kapı motoru', unitPrice: '5000' }] });
  await owner.post(`/quotes/${pq.id}/send`);

  return { owner, tech, techPhone, managerPhone, building: b, elevator: e as { id: string; code: string }, workOrderId: woId, quoteId: pq.id as string };
}
export type World = Awaited<ReturnType<typeof buildWorld>>;
