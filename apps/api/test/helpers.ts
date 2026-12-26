import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/bootstrap.js';
import { seed } from '../src/seed.js';
import { SMS_PROVIDER, type ConsoleSmsProvider } from '../src/auth/sms/sms.provider.js';
import { MessageWorker } from '../src/messaging/message.worker.js';
import { EMAIL_PROVIDER, PUSH_PROVIDER, type FakeEmailProvider, type FakePushProvider } from '../src/messaging/providers.js';
import { PAPER, pdfPageSizes } from '../src/common/pdf-paper.js';

export const OWNER = { phone: '+905321111111', password: 'Baslangic123', firstName: 'Ali', lastName: 'Yetkili' };
export const OTHER_OWNER = { phone: '+905329999999', password: 'Baslangic123', firstName: 'Veli', lastName: 'Baska' };
export const STRONG = 'YeniSifre456';

const TABLES = [
  'important_mark', 'saved_view', 'scoped_search_day', 'company_document', 'task_file', 'supplier_contact', 'supplier', 'qr_permission_request', 'mobile_device', 'field_unprocessed', 'account_deletion_request',
  'report_export', 'report_digest', 'stock_value_snapshot', 'monthly_fleet_snapshot',
  'staff_reminder', 'staff_document', 'asset_assignment', 'asset', 'expense', 'staff_ledger', 'advance',
  'timesheet_month', 'attendance_event', 'leave_ledger', 'leave_request', 'staff_profile',
  'message', 'push_subscription', 'notification_preference', 'message_template', 'email_suppression',
  'account_reminder', 'export_batch', 'opening_import', 'online_payment', 'cheque', 'cash_movement', 'payment', 'account_allocation', 'account_entry', 'cash_account',
  'inspection_reminder', 'inspection_appointment', 'inspection_defect', 'inspection_file', 'inspection',
  'work_order_entry', 'work_order_inspection', 'work_order_material', 'work_order_customer_task', 'work_order_step', 'work_order_member', 'work_order',
  'fault_part_request_line', 'fault_part_request',
  'quote_en81_item', 'quote_customer_task', 'quote_line', 'quote', 'contract_price', 'contract_elevator', 'contract',
  'stock_movement_line', 'stock_movement', 'stock_balance', 'material', 'depot',
  'conversation_message', 'conversation_read', 'conversation', 'announcement_recipient', 'announcement',
  'task', 'call_note', 'elevator', 'building', 'customer', 'contact',
  'notification', 'stored_file', 'audit_log', 'document_sequence', 'invite_code', 'verification_code',
  'fault_survey', 'fault', 'maintenance', 'on_call_week', 'session', 'role_assignment', 'user_permission_override', 'role_permission', 'role', 'app_user',
];

export async function resetData() {
  const client = new pg.Client({ connectionString: process.env.TEST_OWNER_DATABASE_URL });
  await client.connect();
  await client.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
  // Firma satırları korunur (kimlikleri sabit kalsın, uygulamanın firma önbelleği geçerli olsun); ayarlar sıfırlanır.
  await client.query(`UPDATE tenant SET settings = '{}'::jsonb, logo_file_id = NULL, name = CASE slug WHEN 'baska' THEN 'Başka Firma' ELSE 'Artlift Asansör' END`);
  const a = await seed({
    databaseUrl: process.env.APP_DATABASE_URL!,
    tenant: { slug: 'artlift', name: 'Artlift Asansör' },
    owner: OWNER,
  });
  const b = await seed({
    databaseUrl: process.env.APP_DATABASE_URL!,
    tenant: { slug: 'baska', name: 'Başka Firma' },
    owner: OTHER_OWNER,
  });
  // Sessiz saat testte kapalı başlar (testler günün her saatinde aynı sonucu versin); sessiz saat testi kendisi açar.
  // Tohumlamadan sonra yazılır: firma satırı TRUNCATE ... CASCADE ile silinip yeniden oluşabilir.
  await client.query(`UPDATE tenant SET settings = settings || '{"messaging":{"quietHours":{"enabled":false,"start":"21:00","end":"08:30"}}}'::jsonb`);
  await client.end();
  return { a, b };
}

export async function startApp() {
  const { app } = await createApp();
  await app.init();
  return app;
}

export function sms(app: INestApplication) {
  return app.get<ConsoleSmsProvider>(SMS_PROVIDER);
}

/** Giden kutusu işçisini çalıştırır (testte zamanlayıcı kapalı): sıradaki SMS/e-posta/push gönderilir. */
export function flush(app: INestApplication, now?: Date) {
  return app.get(MessageWorker).run(now);
}

export function emails(app: INestApplication) {
  return app.get<FakeEmailProvider>(EMAIL_PROVIDER);
}

export function pushes(app: INestApplication) {
  return app.get<FakePushProvider>(PUSH_PROVIDER);
}

/** İşçiyi çalıştırıp gönderilen SMS'leri döner. */
export async function sentSms(app: INestApplication) {
  await flush(app);
  return sms(app).outbox.map((m) => ({ phone: m.phone, text: m.text }));
}

/** Tarayıcı gibi çerezleri saklayan istemci. */
export function client(app: INestApplication, tenant = 'artlift') {
  const agent = request.agent(app.getHttpServer());
  const h = { 'x-tenant': tenant, 'x-requested-with': 'artlift' };
  return {
    agent,
    tenant,
    get: (url: string) => agent.get(`/api/v1${url}`).set(h),
    post: (url: string, body?: object) => agent.post(`/api/v1${url}`).set(h).send(body ?? {}),
    patch: (url: string, body: object) => agent.patch(`/api/v1${url}`).set(h).send(body),
    put: (url: string, body: object) => agent.put(`/api/v1${url}`).set(h).send(body),
    del: (url: string) => agent.delete(`/api/v1${url}`).set(h),
  };
}

export type Client = ReturnType<typeof client>;

/** Giriş yapar; geçici şifre zorunluluğu varsa şifreyi değiştirir. */
export async function loginAs(app: INestApplication, phone: string, password: string, tenant = 'artlift') {
  const c = client(app, tenant);
  const res = await c.post('/auth/login', { phone, password });
  if (res.status !== 200) throw new Error(`Giriş başarısız: ${res.status} ${JSON.stringify(res.body)}`);
  if (res.body.mustChangePassword) {
    const ch = await c.post('/me/password', { currentPassword: password, newPassword: STRONG });
    if (ch.status !== 204) throw new Error(`Şifre değişmedi: ${JSON.stringify(ch.body)}`);
  }
  return c;
}

export async function roleId(c: Client, name: string): Promise<string> {
  const res = await c.get('/roles');
  const role = (res.body as { id: string; name: string }[]).find((r) => r.name === name);
  if (!role) throw new Error(`Rol yok: ${name}`);
  return role.id;
}

/** Yeni personel oluşturur ve geçici şifresiyle giriş yapıp kalıcı şifre belirler. */
export async function createStaff(app: INestApplication, owner: Client, roleName: string, phone: string) {
  const res = await owner.post('/users', {
    firstName: 'Test',
    lastName: roleName,
    phone,
    roleAssignments: [{ roleId: await roleId(owner, roleName) }],
  });
  if (res.status !== 201) throw new Error(`Personel oluşturulamadı: ${JSON.stringify(res.body)}`);
  const c = await loginAs(app, phone, res.body.tempPassword, owner.tenant);
  return { id: res.body.user.id as string, client: c };
}

/**
 * Evrak boyutu (docs/02 "Evrak boyutu"): PDF'i ikili olarak indirir ve her sayfasının verilen kâğıt boyutunda
 * ve dikey olduğunu döner. Ör. `expect(await pdfPaper(owner, '/payments/x/receipt.pdf')).toBe('A5')`.
 */
export async function pdfPaper(c: Client, url: string): Promise<string> {
  const res = await c.agent
    .get(`/api/v1${url}`)
    .set({ 'x-tenant': c.tenant })
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (x: Buffer) => chunks.push(x));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  if (res.status !== 200) return `HTTP ${res.status}`;
  return paperOf(res.body as Buffer);
}

/** PDF'in kâğıt boyutu: tüm sayfalar aynı ve dikey ise 'A4' / 'A5', değilse sayfa ölçüleri. */
export function paperOf(buf: Buffer): string {
  const sizes = pdfPageSizes(buf);
  const names = sizes.map((s) => (Object.entries(PAPER).find(([, p]) => Math.abs(p.width - s.width) < 0.1 && Math.abs(p.height - s.height) < 0.1)?.[0] ?? `${s.width}x${s.height}`));
  const set = [...new Set(names)];
  return sizes.length && set.length === 1 ? set[0]! : names.join(',') || 'boş';
}

/**
 * 24.12.2026 (Aktif şantiyeler): onaylanan revizyon/montaj teklifi onayla birlikte kendiliğinden "Planlanacak" iş emri
 * açar. Eskiden "İş emri aç" (`/work-orders/from-quote`) ile alınan iş emri artık buradan okunur.
 */
export async function workOrderOf(c: Client, quoteId: string) {
  const q = await c.get(`/quotes/${quoteId}`);
  const id = q.body?.sourceOfWorkOrder?.id as string | undefined;
  if (!id) throw new Error(`Teklifin iş emri yok: ${q.status} ${JSON.stringify({ status: q.body?.status, code: q.body?.code })}`);
  return c.get(`/work-orders/${id}`);
}
