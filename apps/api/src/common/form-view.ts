import type { CheckResult } from '@artlift/shared';
import type { ReceiptPdfData } from '../account/account.pdf.js';
import type { FaultPdfData } from '../faults/fault.pdf.js';
import { pdfMessages, periodLabel, type MaintenancePdfData } from '../maintenance/maintenance.pdf.js';
import { formatMoney } from '../quotes/quote.pdf.js';
import { stepSections, type WorkOrderPdfData } from '../work-orders/work-order.pdf.js';

/**
 * SMS bağlantısıyla (/f/<anahtar>) açılan formun telefonda okunur hâli (Cenk 23.12.2026: "mobilde rahat okunabilir").
 * PDF ile aynı veriden kurulur; PDF'e girmeyen hiçbir bilgi (ücret, maliyet, iç not, bildirenin telefonu) buraya da girmez.
 * Metinler PDF'in çeviri anahtarlarından gelir.
 */
export type FormViewKind = 'maintenance' | 'fault' | 'workOrder' | 'receipt';
export type FormViewTone = 'ok' | 'warn' | 'bad' | 'muted';
export type FormViewSection =
  | { type: 'checklist'; title: string; summary: string; groups: { title: string; items: { title: string; result: CheckResult }[] }[]; legend: Record<CheckResult, string> }
  | { type: 'list'; title: string; tone?: FormViewTone; items: { text: string; extra?: string; tone?: FormViewTone }[]; empty?: string; /** Kâğıtta basılmaz (kontrol listesinde zaten var). */ screenOnly?: boolean }
  | { type: 'text'; title: string; body: string }
  | { type: 'pairs'; title?: string; items: { label: string; value: string }[] }
  | { type: 'signatures'; items: { label: string; name: string; image: string | null; missing: string | null }[] };
export type FormView = {
  kind: FormViewKind;
  title: string;
  number: string;
  /** Başlığın altındaki kısa satır (dönem, tarih). */
  subtitle: string;
  company: { name: string; phone: string; email: string; address: string; taxOffice: string; taxNumber: string; color: string; hasLogo: boolean };
  /** Öne çıkan sonuç (makbuz tutarı, asansör durumu). */
  highlight: { label: string; value: string; tone: FormViewTone } | null;
  /** Belge iptal edildi gibi büyük uyarı. */
  banner: string | null;
  facts: { label: string; value: string }[];
  sections: FormViewSection[];
  footer: string;
  /** Mesaj şablonu denemesindeki örnek belge (gerçek kayıt değil). */
  sample?: boolean;
};

type Company = { name: string; phone: string; email: string; address: string; taxOffice?: string; taxNumber?: string; color: string; logo: Buffer | null };

const company = (c: Company): FormView['company'] => ({ name: c.name, phone: c.phone, email: c.email, address: c.address, taxOffice: c.taxOffice ?? '', taxNumber: c.taxNumber ?? '', color: c.color, hasLogo: !!c.logo });
const dataUrl = (b: Buffer | null) => (b ? `data:${b[0] === 0x89 ? 'image/png' : 'image/jpeg'};base64,${b.toString('base64')}` : null);
const loc = (locale: string) => (locale === 'tr' ? 'tr-TR' : 'en-GB');
const dateTime = (d: Date, locale: string) => new Intl.DateTimeFormat(loc(locale), { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);
const date = (d: Date, locale: string) => new Intl.DateTimeFormat(loc(locale), { dateStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);
const day = (s: string, locale: string) => date(new Date(`${s}T12:00:00Z`), locale);
const partsList = (parts: { name: string; quantity: number; unit?: string | null }[], t: Record<string, string>) =>
  parts.map((p) => ({ text: p.name, extra: `${p.quantity}${p.unit ? ` ${t[`unit_${p.unit}`] ?? p.unit}` : ''}` }));
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

export function maintenanceView(d: MaintenancePdfData): FormView {
  const t = pdfMessages(d.locale);
  const items = d.checklist.flatMap((g) => g.items);
  const result = (id: string): CheckResult => d.answers[id] ?? 'NA';
  const ok = items.filter((i) => result(i.id) === 'OK').length;
  const bad = d.checklist.flatMap((g) => g.items.filter((i) => result(i.id) === 'FAULT').map((i) => ({ text: i.title, extra: g.title, tone: 'bad' as const })));
  const sections: FormViewSection[] = [];
  if (bad.length) sections.push({ type: 'list', title: t.faults!, tone: 'bad', items: bad, screenOnly: true });
  sections.push({
    type: 'checklist',
    title: t.checklist!,
    summary: fill(t.view_okOf ?? '{ok}/{total}', { ok, total: items.length }),
    groups: d.checklist.map((g) => ({ title: g.title, items: g.items.map((i) => ({ title: i.title, result: result(i.id) })) })),
    legend: { OK: t.ok!, FAULT: t.fault!, NA: t.na! },
  });
  if (d.parts.length) sections.push({ type: 'list', title: t.parts!, items: partsList(d.parts, t) });
  if (d.note) sections.push({ type: 'text', title: t.note!, body: d.note });
  sections.push({
    type: 'signatures',
    items: [
      { label: t.technicianSignature!, name: d.technician, image: null, missing: null },
      { label: t.customerSignature!, name: d.signature ? d.signerName : '', image: dataUrl(d.signature), missing: d.signature ? null : [t.unsigned, d.signatureMissingReason].filter(Boolean).join(' · ') },
    ],
  });
  return {
    kind: 'maintenance',
    title: t.title!,
    number: d.number,
    subtitle: `${t.period}: ${periodLabel(d.period, d.locale)}`,
    company: company(d.company),
    highlight: { label: t.checklist!, value: bad.length ? fill(t.view_faultCount ?? '{count}', { count: bad.length }) : (t.view_allOk ?? t.ok!), tone: bad.length ? 'bad' : 'ok' },
    banner: null,
    facts: [
      { label: t.customer!, value: d.customer },
      { label: t.building!, value: d.building },
      { label: t.address!, value: d.address || '—' },
      { label: t.elevator!, value: `${d.elevator.name} (${d.elevator.code})` },
      { label: t.identityNo!, value: d.elevator.identityNo || '—' },
      { label: t.elevatorType!, value: d.elevator.type },
      { label: t.technician!, value: d.technician },
      { label: t.time!, value: `${dateTime(d.startedAt, d.locale)} – ${dateTime(d.completedAt, d.locale)}` },
    ],
    sections,
    footer: t.footer!,
  };
}

export function faultView(d: FaultPdfData): FormView {
  const t = pdfMessages(d.locale);
  const faulty = new Set(d.faultyItems);
  const checked = d.checklist.flatMap((g) => g.items.filter((i) => faulty.has(i.id)).map((i) => ({ text: i.title, tone: 'bad' as const })));
  const sections: FormViewSection[] = [];
  if (d.description) sections.push({ type: 'text', title: t.f_description!, body: d.description });
  sections.push({ type: 'pairs', items: [{ label: t.f_cause!, value: t[`cause_${d.cause}`] ?? (d.cause || '—') }] });
  sections.push({ type: 'list', title: t.f_checked!, tone: 'bad', items: checked, empty: t.f_noneMarked! });
  if (d.parts.length) sections.push({ type: 'list', title: t.parts!, items: partsList(d.parts, t) });
  if (d.note) sections.push({ type: 'text', title: t.note!, body: d.note });
  sections.push({
    type: 'signatures',
    items: [
      { label: t.f_performer!, name: d.technician, image: null, missing: null },
      { label: t.customerSignature!, name: d.signature ? d.signerName : '', image: dataUrl(d.signature), missing: d.signature ? null : t.unsigned! },
    ],
  });
  return {
    kind: 'fault',
    title: t.f_title!,
    number: d.number,
    subtitle: `${t.f_resolvedAt}: ${dateTime(d.resolvedAt, d.locale)}`,
    company: company(d.company),
    highlight: { label: t.f_runState!, value: t[`run_${d.runState}`] ?? d.runState, tone: d.runState === 'WORKING' ? 'ok' : 'warn' },
    banner: null,
    facts: [
      { label: t.customer!, value: d.customer },
      { label: t.building!, value: d.building },
      { label: t.address!, value: d.address || '—' },
      { label: t.elevator!, value: `${d.elevator.name} (${d.elevator.code})` },
      { label: t.f_openedAt!, value: dateTime(d.openedAt, d.locale) },
      { label: t.f_arrivedAt!, value: d.arrivedAt ? dateTime(d.arrivedAt, d.locale) : '—' },
      { label: t.f_resolvedAt!, value: dateTime(d.resolvedAt, d.locale) },
      { label: t.technician!, value: d.technician },
    ],
    sections,
    footer: t.footer!,
  };
}

export function receiptView(d: ReceiptPdfData): FormView {
  const t = pdfMessages(d.locale);
  const l = d.locale === 'tr' ? 'tr' : 'en';
  const facts = [
    { label: t.r_customer!, value: d.customer },
    ...(d.payerName ? [{ label: t.r_payer!, value: d.payerName }] : []),
    { label: t.r_method!, value: t[`r_method_${d.method}`] ?? d.method },
    ...(d.cheque ? [{ label: t.r_cheque!, value: `${d.cheque.bank} · ${d.cheque.chequeNo} · ${day(d.cheque.dueOn, l)}` }] : []),
    ...(d.collectedBy ? [{ label: t.r_collectedBy!, value: d.collectedBy }] : []),
  ];
  return {
    kind: 'receipt',
    title: t.r_title!,
    number: d.number,
    subtitle: `${t.r_date}: ${day(d.paidOn, l)}`,
    company: company(d.company),
    highlight: { label: t.r_amount!, value: formatMoney(d.amount, l, d.currency), tone: d.reversed ? 'muted' : 'ok' },
    banner: d.reversed ? t.r_reversed! : null,
    facts,
    sections: [],
    footer: t.r_footer!,
  };
}

export function workOrderView(d: WorkOrderPdfData): FormView {
  const t = pdfMessages(d.locale);
  const w = (k: string) => t[`w_${k}`] ?? k;
  const tone = { ok: 'ok', muted: 'muted', warn: 'warn' } as const;
  const sections: FormViewSection[] = stepSections(d.steps, w).map((s) => ({
    type: 'list' as const,
    title: s.title,
    items: s.rows.map((r) => ({ text: r.text, extra: r.extra || undefined, tone: tone[r.tone] })),
  }));
  if (d.customerTasks.length)
    sections.push({ type: 'list', title: w('customerTasks'), items: d.customerTasks.map((c) => ({ text: c.title, extra: w(c.status === 'DONE' ? 'taskDone' : 'taskPending'), tone: c.status === 'DONE' ? 'ok' : 'warn' })) });
  sections.push({
    type: 'signatures',
    items: [
      { label: w('deliveredBy'), name: d.deliveredBy, image: null, missing: null },
      { label: w('receivedBy'), name: d.receiverName, image: dataUrl(d.signature), missing: d.signature ? null : [w('unsigned'), d.signatureMissingReason].filter(Boolean).join(' · ') },
    ],
  });
  return {
    kind: 'workOrder',
    title: w('title'),
    number: d.number,
    subtitle: `${w(`type_${d.type}`)} · ${w('delivered')}: ${date(d.deliveredAt, d.locale)}`,
    company: company(d.company),
    highlight: null,
    banner: null,
    facts: [
      { label: w('customer'), value: d.customer },
      { label: w('building'), value: d.building },
      { label: w('address'), value: d.address || '—' },
      { label: w('workTitle'), value: d.title },
      { label: w('elevators'), value: d.elevators.map((e) => `${e.name} (${e.code})`).join(', ') || '—' },
      ...(d.startedAt ? [{ label: w('started'), value: date(d.startedAt, d.locale) }] : []),
      ...(d.completedAt ? [{ label: w('completed'), value: date(d.completedAt, d.locale) }] : []),
      ...(d.warrantyUntil ? [{ label: w('warrantyUntil'), value: day(d.warrantyUntil, d.locale) }] : []),
    ],
    sections,
    footer: w('footer'),
  };
}
