import { expect, type Page } from '@playwright/test';

const H = { 'x-requested-with': 'artlift' };
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

/** Görevler Todoist düzeni (24.12.2026): örnek görevler API'den açılır (E2E öneki), sonra ekran gerçek kullanıcı gibi kullanılır. */
export async function seedTasks(page: Page, tag: string) {
  const me = (await (await page.request.get('/api/v1/me', { headers: H })).json()).user.id as string;
  // Önceki denemelerin açık E2E görevleri silinir (liste kısa kalsın, sürükleme ekranda olsun).
  await cleanupTasks(page);
  const mk = async (data: Record<string, unknown>) => (await (await page.request.post('/api/v1/tasks', { headers: H, data: { assigneeId: me, ...data } })).json()) as { id: string; version: number };
  const today15 = new Date();
  // Bugün 15:00 (Türkiye) geçtiyse 1 saat sonrası; 23:00'ten sonra gece yarısını aşmasın diye kalan sürenin yarısı.
  const t15 = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(today15)}T15:00:00+03:00`);
  const toMidnight = (t15.getTime() + 9 * 3_600_000 - Date.now()) / 60_000;
  const due = t15.getTime() > Date.now() ? t15.toISOString() : inMinutes(Math.min(60, toMidnight / 2));
  const a = await mk({ title: `${tag} Buton siparişi`, note: 'Ametal Asansör · Efe Plaza', dueAt: due, priority: 'VERY_URGENT' });
  const b = await mk({ title: `${tag} Kapı kontağı fiyatı al`, dueAt: due, priority: 'IMPORTANT' });
  const c = await mk({ title: `${tag} Yönetici ile görüş`, note: 'Gökçe Apartmanı', dueAt: inMinutes(-30), priority: 'URGENT' });
  // Saatsiz, yarın (yalnız gün).
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + 86_400_000));
  const d = await mk({ title: `${tag} Muayene evrakını hazırla`, dueAt: `${tomorrow}T09:00:00+03:00`, allDay: true });
  const e = await mk({ title: `${tag} Halat ölçüsü sor`, dueAt: null });
  await mk({ title: 'Fiyat al', note: 'Ametal ve Yükseliş', parentId: a.id, dueAt: null });
  return { a, b, c, d, e, me };
}

export async function openTasks(page: Page) {
  await page.goto('/tasks');
  await expect(page.getByTestId('task-quick-add')).toBeVisible();
}

/**
 * Açık E2E görevlerini siler. Test sonunda da çağrılır: bugünkü görevler ana sayfada "Bugünkü görevlerim" kutusunu
 * açar ve sonraki ana sayfa testlerinin ilk ekranını aşağı iter.
 */
export async function cleanupTasks(page: Page) {
  const old = await (await page.request.get('/api/v1/tasks?view=all&status=open&limit=200', { headers: H })).json();
  for (const x of (old.items ?? []) as { id: string; title: string }[]) if (x.title.startsWith('E2E')) await page.request.post(`/api/v1/tasks/${x.id}/delete`, { headers: H, data: {} });
}
