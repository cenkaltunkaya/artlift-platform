import { checklistNaDefaults, codeFromQr, unansweredItems, type Checklist, type CheckResult } from '@artlift/shared';
import { hasInk } from '../lib/signature-png';
import type { OutboxItem } from '../offline/types';
import type { Draft } from './drafts';
import { withLocalProgress } from './local-state';
import type { FieldPackage, SyncBuilding, SyncElevator } from './types';

/**
 * Bakım formunun saf mantığı (ekrandan ayrı, testli). Web saha ekranıyla aynı davranış:
 * apps/web/src/components/maintenance/checklist.tsx, components/field/form-parts.tsx, app/(panel)/field/[id]/page.tsx.
 */

type Group = Checklist[number];
type Answers = Record<string, CheckResult>;

/** Web'deki düğme sırası: uygun değil · uygun · yok (✗ ✓ –). İki araçta el alışkanlığı aynı kalsın. */
export const RESULT_ORDER = ['FAULT', 'OK', 'NA'] as const satisfies readonly CheckResult[];

export const groupComplete = (g: Group, a: Answers) => g.items.every((i) => a[i.id]);

/** Grup başlığındaki özet: "3/7", "1 uygun değil", tümü "yok" ise "Bu asansörde yok". */
export function groupProgress(g: Group, a: Answers) {
  const ids = g.items.map((i) => i.id);
  const done = ids.filter((id) => a[id]).length;
  const faults = ids.filter((id) => a[id] === 'FAULT').length;
  const full = done === ids.length;
  return { done, total: ids.length, faults, full, allNa: full && ids.length > 0 && ids.every((id) => a[id] === 'NA') };
}

/** İlk açılışta kapalı gruplar: yalnız sıradaki (ilk eksik) grup açık. Taslaktan dönünce bitmiş gruplar kapalı gelir. */
export function initialClosed(checklist: Checklist, a: Answers): Set<string> {
  const current = checklist.find((g) => !groupComplete(g, a));
  return new Set(checklist.filter((g) => g.id !== current?.id).map((g) => g.id));
}

/**
 * Gruptaki maddeler işaretlenince yeni cevaplar ve kapalı grup kümesi. Grup bu dokunuşla tamamlandıysa kapanır
 * ve sıradaki eksik grup (sonrakilerden, yoksa baştan) açılır; usta kaydırmadan ilerler.
 */
export function applyAnswers(checklist: Checklist, a: Answers, closed: Set<string>, g: Group, ids: string[], v: CheckResult) {
  const next: Answers = { ...a, ...Object.fromEntries(ids.map((id) => [id, v])) };
  let nextClosed = closed;
  if (!groupComplete(g, a) && groupComplete(g, next)) {
    const after = checklist.slice(checklist.indexOf(g) + 1).find((x) => !groupComplete(x, next)) ?? checklist.find((x) => !groupComplete(x, next));
    nextClosed = new Set([...closed, g.id].filter((x) => x !== after?.id));
  }
  return { answers: next, closed: nextClosed };
}

/**
 * ekran-telefon-18: asansörün tahrik tipine uymayan bölümler "bu asansörde yok" olarak hazır gelir (web ile aynı ortak kural,
 * `checklistNaDefaults`). Teknisyenin işaretlediği cevap her zaman geçerlidir; tahrik tipi bilinmiyorsa hiçbir şey dolmaz.
 */
export const withAbsentGroups = (checklist: Checklist, driveType: string | null | undefined, a: Answers): Answers => ({ ...checklistNaDefaults(checklist, driveType), ...a });

/** "Kalan N madde uygun": yalnız boş maddeleri doldurur, işaretlenmişlere dokunmaz. */
export function restOk(checklist: Checklist, a: Answers): Answers {
  return { ...a, ...Object.fromEntries(unansweredItems(checklist, a).map((id) => [id, 'OK' as const])) };
}

/** Maddenin bulunduğu grup (Eksik maddeye git). */
export const groupOf = (checklist: Checklist, itemId: string) => checklist.find((g) => g.items.some((i) => i.id === itemId));

export type CompletionProblem = 'unanswered' | 'manager' | 'signerName';

/**
 * Tamamlamadan önce istemci denetimi; sunucuyla aynı kural (apps/api/src/field/uploads.ts splitUploads,
 * assertManagerInformed): tüm maddeler işaretli, yönetici bilgilendirildi, imza atıldıysa imzalayanın adı en az 2 harf.
 * İmza zorunlu değil (09.12.2026); imza yoksa açıklama isteğe bağlı, sunucu yöneticiye SMS ile form bağlantısı gönderir.
 */
export function completionProblems(checklist: Checklist, d: Pick<Draft, 'answers' | 'managerInformed' | 'signature' | 'signerName'>): CompletionProblem[] {
  const out: CompletionProblem[] = [];
  if (unansweredItems(checklist, d.answers).length) out.push('unanswered');
  if (!d.managerInformed) out.push('manager');
  if (hasInk(d.signature) && d.signerName.trim().length < 2) out.push('signerName');
  return out;
}

/** Okutulan QR bu asansörün mü? (Başlatma isteği kodla gider; başka asansörün QR'ı başka bakımı başlatmasın.) */
export const qrMatches = (raw: string, elevatorCode: string) => codeFromQr(raw) === elevatorCode.trim().toUpperCase();

export type NextMaintenance = { id: string; elevator: SyncElevator | undefined; building: SyncBuilding | undefined; remaining: number };

/**
 * Bakım bitince "Sıradaki bakım (N kaldı)": telefondaki paket + kuyruk (başlatılmış/tamamlanmış sayılanlar düşer),
 * Bugün listesinin varsayılan sırası (bölge, asansör kodu). Web: bekleyen ilk bakım, kendisi hariç.
 */
export function pickNextMaintenance(
  pkg: FieldPackage,
  outbox: OutboxItem[] | undefined,
  currentId: string,
  view: { elevator: (id: string) => SyncElevator | undefined; building: (id: string) => SyncBuilding | undefined },
): NextMaintenance | null | undefined {
  const todo = withLocalProgress(pkg, outbox)
    .maintenances.filter((m) => m.status === 'PLANNED' && m.id !== currentId)
    .map((m) => {
      const e = view.elevator(m.elevatorId);
      return { m, e, b: e ? view.building(e.buildingId) : undefined };
    })
    .sort((x, y) => (x.b?.region ?? '').localeCompare(y.b?.region ?? '', 'tr') || (x.e?.code ?? '').localeCompare(y.e?.code ?? ''));
  const first = todo[0];
  if (!first) return null;
  return { id: first.m.id, elevator: first.e, building: first.b, remaining: todo.length };
}

/** Araçtaki adet (parça seçicide "araçta: N"); paket miktarı metin olarak gelir. */
export function vehicleQty(stock: { materialId: string; quantity: string }[], materialId: string | null | undefined): number | null {
  if (!materialId) return null;
  const s = stock.find((x) => x.materialId === materialId);
  return s ? Number(s.quantity) : null;
}

/** Miktar değişimi (web ile aynı): 3 basamağa yuvarlanır; 0 ve altı satırı siler. */
export function changeQuantity<P extends { quantity: number }>(parts: P[], i: number, next: number): P[] {
  const q = Math.round(next * 1000) / 1000;
  if (!(q > 0)) return parts.filter((_, j) => j !== i);
  return parts.map((p, j) => (j === i ? { ...p, quantity: q } : p));
}

/** Listeden seçim: aynı parça zaten varsa miktarı 1 artar, yoksa 1 adetle eklenir. */
export function pickPart<P extends { materialId?: string | null; quantity: number }>(parts: P[], add: P): P[] {
  const i = add.materialId ? parts.findIndex((p) => p.materialId === add.materialId) : -1;
  return i >= 0 ? changeQuantity(parts, i, parts[i]!.quantity + 1) : [...parts, add];
}

/** Arama için sadeleştirme: küçük harf (Türkçe), şapka/nokta işaretleri atılır, ı → i. */
export const normText = (s: string) =>
  s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');

/**
 * Parça araması (telefondaki katalog): her kelime aranır; Türkçe ek alınca yumuşayan son harf de denenir
 * ("kontak" → "kontağı", "kapak" → "kapağı", "dolap" → "dolabı", "kilit" → "kilidi"). Saha incelemesi 19.12, hata 5.
 */
export function partMatches(haystack: string, query: string): boolean {
  const h = normText(haystack);
  const words = normText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const soft: Record<string, string> = { k: 'g', p: 'b', t: 'd' };
  return words.every((w) => {
    if (h.includes(w)) return true;
    const last = w.slice(-1);
    return w.length >= 3 && last in soft && h.includes(w.slice(0, -1) + soft[last]);
  });
}

/** Telefon biçimi ortak paketten (web ile aynı). */
export { formatPhone } from '@artlift/shared';

/** Yol tarifi bağlantısı (asansör kartıyla aynı biçim). */
export function directionsUrl(os: string, b: { latitude: number | null; longitude: number | null } | undefined): string | null {
  if (!b || b.latitude == null || b.longitude == null) return null;
  if (os === 'ios') return `maps:0,0?q=${b.latitude},${b.longitude}`;
  if (os === 'android') return `geo:${b.latitude},${b.longitude}?q=${b.latitude},${b.longitude}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${b.latitude},${b.longitude}`;
}
