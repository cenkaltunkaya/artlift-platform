'use client';
import { useHideTabBar } from '@/lib/immersive';
import { calculateQuoteTotals, formatDecimalInput, moneyInputError, QUOTE_TYPES, QUOTE_UNITS, WITHHOLDING_TENTHS, type DiscountType, type QuoteType, type QuoteUnit } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpDown, Calculator, ChevronDown, Clock, Copy, FileText, ListOrdered, Lock, PenLine, Percent, ReceiptText, Send, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/quotes/customer-picker';
import { QuoteAmountBox, QuoteTotals } from '@/components/quotes/quote-view';
import { en81FromDetail, tasksFromDetail, WorkItemsEditor, workItemsBody, workItemsInvalid, type En81State, type TaskState } from '@/components/quotes/work-items';
import { MaterialSearch } from '@/components/stock/material-search';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/field';
import { FoldItem } from '@/components/ui/accordion';
import { Alert, Card, CardHeader } from '@/components/ui/misc';
import { useUnsavedGuard } from '@/lib/unsaved';
import { api, ApiError, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { normDecimal, useQuoteFormat, type QuoteDetail, type QuoteSettingsView } from '@/lib/quotes';
import { useCan, useMe } from '@/lib/session';
import { useDate } from '@/lib/format';
import type { Building, Elevator, Page } from '@/lib/types';

type LineState = {
  key: string;
  id?: string;
  materialId: string | null;
  materialCode: string | null;
  elevatorId: string | null;
  name: string;
  description: string;
  quantity: string;
  unit: QuoteUnit;
  unitPrice: string;
  discountType: DiscountType;
  discountValue: string;
  vatRate: string;
  unitCost: string;
  laborCost: string;
  /** Kayıtlı maliyeti olan kalem: alan boşaltılırsa maliyet silinir. */
  hadCost: boolean;
  /** Yeni seçilen malzemenin kart alış fiyatı ("1500.00"); maliyet boşsa sunucu bunu kullanır, önizleme de. */
  cardCost: string | null;
  open: boolean;
};

const COSTS_KEY = 'artlift.quote.showCosts';

let seq = 0;
const newKey = () => `l${++seq}`;
/** Sunucudan gelen "1250.00" → formda "1.250,00" (Türkçe); boş değerler boş metin. */
const moneyIn = (v: string | number | null | undefined, locale: string) => formatDecimalInput(v, locale, 2);
/** Miktar ve oranlar: gereksiz ",00" eklenmez ("1", "2,5", "20"). */
const plainIn = (v: string | number | null | undefined, locale: string) => formatDecimalInput(v, locale, 0);
const invalid = (v: string, required = false) => (v.trim() === '' ? required : normDecimal(v) === null);
/** Para alanı: okunamayan veya 2'den fazla kuruş haneli tutar geçersiz (sunucu yuvarlamaz, reddeder). */
const invalidMoney = (v: string) => invalid(v) || moneyInputError(v) !== null;

function fromDetail(q: QuoteDetail, locale: string): LineState[] {
  return q.lines.map((l) => ({
    key: newKey(),
    id: l.id,
    materialId: l.materialId ?? null,
    materialCode: null,
    elevatorId: l.elevator?.id ?? null,
    name: l.name,
    description: l.description ?? '',
    quantity: plainIn(l.quantity, locale),
    unit: l.unit,
    unitPrice: moneyIn(l.unitPrice, locale),
    discountType: l.discountType ?? 'PERCENT',
    discountValue: l.discountType === 'AMOUNT' ? moneyIn(l.discountValue, locale) : plainIn(l.discountValue, locale),
    vatRate: plainIn(l.vatRate, locale),
    unitCost: moneyIn(l.unitCost, locale),
    laborCost: moneyIn(l.laborCost, locale),
    hadCost: Boolean(l.unitCost || l.laborCost),
    cardCost: null,
    open: Boolean(l.description || l.discountValue),
  }));
}

/** Yeni teklifin cihazda saklanan taslağı (kişiye bağlı anahtar; çıkışta silinir). */
export const QUOTE_DRAFT_PREFIX = 'artlift.quote-draft.';
type QuoteDraft = {
  v: 1;
  at: string;
  customer: PickedCustomer | null;
  type: QuoteType;
  buildingId: string;
  elevatorIds: string[];
  title: string;
  note: string;
  terms: string | null;
  validity: string;
  withholding: number;
  discountType: DiscountType;
  discountValue: string;
  lines: LineState[];
  en81: En81State[];
  tasks: TaskState[];
};

/** Teklif taslağı: yeni (initial yok) veya kayıtlı taslağın düzenlenmesi. Toplamlar sunucuyla aynı fonksiyonla anında hesaplanır. */
export function QuoteEditor({ initial, preset }: { initial?: QuoteDetail; preset?: { customer?: PickedCustomer | null; type?: QuoteType; elevatorId?: string; buildingId?: string } }) {
  // Teklif yazılırken telefonun alt menü çubuğu gizlenir: toplam + Kaydet çubuğu en altta kalır (ekran-telefon-05).
  useHideTabBar();
  const t = useTranslations('quotes.editor');
  const tt = useTranslations('quotes.type');
  const tw = useTranslations('quotes.withholding');
  const tc = useTranslations('common');
  const tWork = useTranslations('quotes.workItems');
  const can = useCan();
  const router = useRouter();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useQuoteFormat();
  const locale = useLocale();
  const withCost = can('quote.view_cost');

  const settings = useQuery({ queryKey: ['quote-settings'], queryFn: () => api<QuoteSettingsView>('/settings/quotes'), staleTime: 60_000 });
  const defaultVat = String(settings.data?.defaultVatRate ?? 20);

  const [customer, setCustomer] = useState<PickedCustomer | null>(
    initial ? { id: initial.customer.id, name: initial.customer.name, status: initial.customer.status, addVat: initial.addVat } : (preset?.customer ?? null),
  );
  const [type, setType] = useState<QuoteType>(initial?.type ?? preset?.type ?? 'MAINTENANCE');
  const [buildingId, setBuildingId] = useState(initial?.building?.id ?? preset?.buildingId ?? '');
  const [elevatorIds, setElevatorIds] = useState<string[]>(initial ? initial.elevatorIds : preset?.elevatorId && preset.type !== 'MAINTENANCE' ? [preset.elevatorId] : []);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [terms, setTerms] = useState<string | null>(initial ? initial.terms : null);
  const [validity, setValidity] = useState(initial ? String(initial.validityDays) : '');
  // Yeni teklifte carinin kartındaki varsayılan tevkifat gelir (değiştirilebilir); kayıtlı taslakta kayıtlı değer.
  const [withholding, setWithholding] = useState<number>(initial?.withholdingTenths ?? preset?.customer?.defaultWithholdingTenths ?? 0);
  const [discountType, setDiscountType] = useState<DiscountType>(initial?.discountType ?? 'PERCENT');
  const [discountValue, setDiscountValue] = useState(initial?.discountType === 'AMOUNT' ? moneyIn(initial.discountValue, locale) : plainIn(initial?.discountValue, locale));
  const [lines, setLines] = useState<LineState[]>(() => (initial ? fromDetail(initial, locale) : []));
  const [en81, setEn81Raw] = useState<En81State[]>(() => en81FromDetail(initial?.en81Items, lines));
  const [tasks, setTasksRaw] = useState<TaskState[]>(() => tasksFromDetail(initial?.customerTasks));
  const [dirty, setDirty] = useState(!initial);
  // Yeni teklifin kendiliğinden taslağı (denetim 24.12, web-kod-07): yazılanlar bu cihazda, kişiye bağlı saklanır;
  // geri tuşu, yanlış dokunuş ya da oturum düşmesiyle sayfa kapanırsa "kaldığım yerden devam et" ile geri gelir.
  const me = useMe();
  const draftKey = `${QUOTE_DRAFT_PREFIX}${me.user.id}`;
  const d = useDate();
  const [savedDraft, setSavedDraft] = useState<QuoteDraft | null>(null);
  useEffect(() => {
    if (initial) return;
    try {
      const v = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as QuoteDraft | null;
      if (v && v.v === 1 && Array.isArray(v.lines) && v.lines.length) setSavedDraft(v);
    } catch {
      /* bozuk taslak: yok sayılır */
    }
  }, [initial, draftKey]);
  const dropDraft = () => {
    setSavedDraft(null);
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* depolama kapalı */
    }
  };
  const restoreDraft = () => {
    const v = savedDraft;
    if (!v) return;
    setCustomer(v.customer);
    setType(v.type);
    setBuildingId(v.buildingId);
    setElevatorIds(v.elevatorIds);
    setTitle(v.title);
    setNote(v.note);
    setTerms(v.terms);
    setValidity(v.validity);
    setWithholding(v.withholding);
    setDiscountType(v.discountType);
    setDiscountValue(v.discountValue);
    setLines(v.lines);
    setEn81Raw(v.en81);
    setTasksRaw(v.tasks);
    setPresetApplied(true);
    setDirty(true);
    setSavedDraft(null);
  };
  useEffect(() => {
    // Eski taslak ekranda sorulurken üzerine yazılmaz; kayıtlı teklifin düzenlenmesi sunucuda durur.
    if (initial || savedDraft || !dirty || !lines.length) return;
    const id = setTimeout(() => {
      const v: QuoteDraft = { v: 1, at: new Date().toISOString(), customer, type, buildingId, elevatorIds, title, note, terms, validity, withholding, discountType, discountValue, lines, en81, tasks };
      try {
        localStorage.setItem(draftKey, JSON.stringify(v));
      } catch {
        /* depolama dolu/kapalı: taslak saklanamaz, çıkış uyarısı yine çalışır */
      }
    }, 800);
    return () => clearTimeout(id);
  }, [initial, savedDraft, dirty, draftKey, customer, type, buildingId, elevatorIds, title, note, terms, validity, withholding, discountType, discountValue, lines, en81, tasks]);
  // Yazılan teklif varken sayfadan çıkışta sorulur (denetim 24.12, web-kod-07). Boş yeni teklif değişmiş sayılmaz.
  useUnsavedGuard(dirty && (!!initial || lines.length > 0));
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [presetApplied, setPresetApplied] = useState(false);
  // Ar-Ge tur 7: "Gönder" her zaman onay penceresi açar; pencerede numara, cari ve sunucunun hesapladığı toplam görünür
  // (yanlış belge gitmesin). SMS gidecekse numarası da yazar.
  const [smsConfirm, setSmsConfirm] = useState<{ id: string; phone: string | null; quote: QuoteDetail } | null>(null);
  // Bölümler: yeni teklifte üst bölümler açık, kayıtlı taslakta kapalı gelir (Cenk 18.12: "aç kapa menü").
  const [fold, setFold] = useState<Record<string, boolean>>(() => ({ main: !initial, elevators: !initial }));
  const isOpen = (k: string) => fold[k] ?? false;
  /** Zorla açık duran bölüm (ör. hatalı alan) kapatılamaz; açık görünen bölüm kapatılırken mevcut durumdan hareket edilir. */
  const toggleFold = (k: string, shown: boolean) => setFold((s) => ({ ...s, [k]: !shown }));
  // Maliyet kutuları varsayılan gizli; tercih tarayıcıda hatırlanır (Derya: "Maliyetleri göster" anahtarı).
  const [showCosts, setShowCosts] = useState(false);
  useEffect(() => {
    try {
      setShowCosts(localStorage.getItem(COSTS_KEY) === '1');
    } catch {
      /* gizli sekme: varsayılan */
    }
  }, []);
  const toggleCosts = () =>
    setShowCosts((v) => {
      try {
        localStorage.setItem(COSTS_KEY, v ? '0' : '1');
      } catch {
        /* yalnız bu oturum */
      }
      return !v;
    });

  const termsValue = terms ?? settings.data?.terms[type] ?? '';
  const validityValue = validity || String(settings.data?.validityDays ?? 30);
  const addVat = customer?.addVat ?? initial?.addVat ?? true;
  const touch = () => {
    setDirty(true);
    setError(null);
  };

  const buildings = useQuery({
    queryKey: ['buildings', 'of', customer?.id, 'quote'],
    queryFn: () => api<Page<Building>>(`/buildings?customerId=${customer!.id}&limit=200`),
    enabled: !!customer,
  });
  const elevators = useQuery({
    queryKey: ['elevators', 'of', customer?.id, buildingId, 'quote'],
    queryFn: () => api<Page<Elevator>>(`/elevators?customerId=${customer!.id}${buildingId ? `&buildingId=${buildingId}` : ''}&limit=200`),
    enabled: !!customer,
  });
  const elevatorList = elevators.data?.items ?? [];

  // Asansör sayfasından "bakım teklifi" ile gelindiyse asansör satırı hazır olur.
  if (!initial && !presetApplied && preset?.elevatorId && preset.type === 'MAINTENANCE' && elevators.data && settings.data) {
    const e = elevatorList.find((x) => x.id === preset.elevatorId);
    setPresetApplied(true);
    if (e) setLines([elevatorLine(e)]);
  }

  function elevatorLine(e: Pick<Elevator, 'id' | 'name' | 'code'>): LineState {
    return {
      key: newKey(),
      materialId: null,
      materialCode: null,
      elevatorId: e.id,
      name: `${e.name} (${e.code})`,
      description: '',
      quantity: '1',
      unit: 'MONTH',
      unitPrice: '',
      discountType: 'PERCENT',
      discountValue: '',
      vatRate: defaultVat,
      unitCost: '',
      laborCost: '',
      hadCost: false,
      cardCost: null,
      open: false,
    };
  }

  const setLine = (key: string, p: Partial<LineState>) => {
    touch();
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  };
  const duplicateLine = (key: string) => {
    touch();
    setLines((ls) => ls.flatMap((l) => (l.key === key ? [l, { ...l, key: newKey(), id: undefined, open: false }] : [l])));
  };
  // Kullanıcı denemesi (yetkili-derya F16): silinen kalemin EN 81-20 maddeleri teklifte kalıp iş emrine adım olarak
  // geçiyordu. Bağlı maddeler kalemle birlikte düşer; bağlı olmayanlar için "kapsam dışı mı?" diye sorulur.
  const [removing, setRemoving] = useState<{ key: string; name: string } | null>(null);
  const [outOfScope, setOutOfScope] = useState<Set<string>>(new Set());
  const dropLine = (key: string, alsoDrop: Set<string> = new Set()) => {
    touch();
    setLines((ls) => ls.filter((l) => l.key !== key));
    setEn81Raw((xs) => xs.filter((x) => x.lineKey !== key && !alsoDrop.has(x.key)));
  };
  const removeLine = (key: string) => {
    // Başka kaleme bağlı maddeler etkilenmez; soru yalnız bu kaleme bağlı veya hiçbir kaleme bağlı olmayan madde varsa.
    const affected = en81.some((x) => x.lineKey === key || !x.lineKey || !lines.some((l) => l.key === x.lineKey));
    if (type === 'REVISION' && affected) {
      const l = lines.find((x) => x.key === key);
      setOutOfScope(new Set());
      setRemoving({ key, name: l?.name ?? '' });
      return;
    }
    dropLine(key);
  };

  const maintenance = type === 'MAINTENANCE';
  /** Revizyon/montaj: EN 81-20 maddeleri (revizyon) ve müşteriye ait işler (ikisi). */
  const workType = type === 'REVISION' || type === 'INSTALLATION';
  const setEn81 = (fn: (x: En81State[]) => En81State[]) => {
    touch();
    setEn81Raw(fn);
  };
  const setTasks = (fn: (x: TaskState[]) => TaskState[]) => {
    touch();
    setTasksRaw(fn);
  };
  const lineElevators = new Set(lines.map((l) => l.elevatorId).filter(Boolean));
  const elevatorChecked = (id: string) => (maintenance ? lineElevators.has(id) : elevatorIds.includes(id));
  const toggleElevator = (e: Elevator) => {
    touch();
    if (maintenance) {
      if (lineElevators.has(e.id)) setLines((ls) => ls.filter((l) => l.elevatorId !== e.id));
      else setLines((ls) => [...ls, elevatorLine(e)]);
    } else setElevatorIds((ids) => (ids.includes(e.id) ? ids.filter((x) => x !== e.id) : [...ids, e.id]));
  };

  // Anlık toplamlar (sunucu aynı fonksiyonla kaydeder).
  const preview: ReturnType<typeof calculateQuoteTotals> | null = useMemo(() => {
    try {
      const r = calculateQuoteTotals({
        lines: lines.map((l) => ({
          quantity: normDecimal(l.quantity) ?? '0',
          unitPrice: normDecimal(l.unitPrice) ?? '0',
          discountType: normDecimal(l.discountValue) ? l.discountType : null,
          discountValue: normDecimal(l.discountValue),
          vatRate: normDecimal(l.vatRate) ?? defaultVat,
          // Boş maliyet: sunucu kayıtta kartın alış fiyatını kullanır; önizleme de aynısını yapar.
          unitCost: withCost ? (normDecimal(l.unitCost) ?? (l.hadCost ? null : l.cardCost)) : null,
          laborCost: withCost ? normDecimal(l.laborCost) : null,
        })),
        discountType: normDecimal(discountValue) ? discountType : null,
        discountValue: normDecimal(discountValue),
        withholdingTenths: withholding,
        addVat,
      });
      return r;
    } catch {
      return null;
    }
  }, [lines, discountType, discountValue, withholding, addVat, withCost, defaultVat]);

  const lineInvalid = (l: LineState) =>
    invalid(l.quantity, true) ||
    (normDecimal(l.quantity) !== null && Number(normDecimal(l.quantity)) <= 0) ||
    invalidMoney(l.unitPrice) ||
    invalidMoney(l.discountValue) ||
    (l.discountType === 'PERCENT' && Number(normDecimal(l.discountValue) ?? 0) > 100) ||
    invalid(l.vatRate) ||
    Number(normDecimal(l.vatRate) ?? 0) > 100 ||
    (withCost && (invalidMoney(l.unitCost) || invalidMoney(l.laborCost))) ||
    (!l.materialId && !l.elevatorId && !l.name.trim());
  const generalInvalid = invalidMoney(discountValue) || (discountType === 'PERCENT' && Number(normDecimal(discountValue) ?? 0) > 100);
  const validityInvalid = !/^\d{1,3}$/.test(validityValue) || Number(validityValue) < 1 || Number(validityValue) > 365;
  const itemsInvalid = workType && workItemsInvalid(type === 'REVISION' ? en81 : [], tasks);
  const ready = !!customer && !lines.some(lineInvalid) && !generalInvalid && !validityInvalid && !itemsInvalid;
  // Ar-Ge 19.12.2026: gönderilemeyecek teklifte "Gönder" baştan kapalı ve nedeni yazılı. Aday müşteride asansör kaydı
  // olmadan (kalemlere asansör ve durak bilgisi elle yazılarak) bakım teklifi gönderilebilir.
  const freeMaintenance = maintenance && lines.length > 0 && lineElevators.size === 0;
  const prospect = customer?.status === 'PROSPECT';
  const sendBlock = lines.length === 0 ? t('needLinesToSend') : freeMaintenance && !prospect ? t('needElevatorToSend') : null;
  const reason = !customer ? t('needCustomer') : lines.some(lineInvalid) ? t('needLineFix') : generalInvalid || validityInvalid || itemsInvalid ? t('needFix') : can('quote.send') ? sendBlock : null;

  // Bina seçilmediyse ve seçilen asansörlerin hepsi tek binadaysa teklif o binaya bağlanır
  // (bina yöneticisi portalda yalnızca kendi binasının tekliflerini görür).
  const chosenElevators = maintenance ? [...lineElevators] : elevatorIds;
  const chosenBuildings = [...new Set(elevatorList.filter((e) => chosenElevators.includes(e.id)).map((e) => e.building.id))];
  const effectiveBuilding = buildingId || (chosenBuildings.length === 1 ? chosenBuildings[0]! : '');

  const body = () => ({
    type,
    customerId: customer!.id,
    buildingId: effectiveBuilding || null,
    elevatorIds: maintenance ? [] : elevatorIds.filter((id) => !buildingId || elevatorList.some((e) => e.id === id)),
    title: title.trim(),
    note: note.trim(),
    terms: termsValue.trim(),
    validityDays: Number(validityValue),
    withholdingTenths: withholding,
    discountType: normDecimal(discountValue) ? discountType : null,
    discountValue: normDecimal(discountValue),
    lines: lines.map((l) => {
      const dv = normDecimal(l.discountValue);
      const cost = (v: string, had: boolean) => {
        const n = normDecimal(v);
        if (n) return n;
        // Boş bırakılan malzeme maliyetini sunucu karttaki alış fiyatından doldurur; kayıtlı maliyet silinmek istenirse null.
        return had ? null : undefined;
      };
      return {
        ...(l.id ? { id: l.id } : {}),
        materialId: l.materialId,
        elevatorId: l.elevatorId,
        ...(l.name.trim() ? { name: l.name.trim() } : {}),
        description: l.description.trim() || null,
        quantity: normDecimal(l.quantity),
        unit: l.unit,
        unitPrice: normDecimal(l.unitPrice) ?? '0',
        discountType: dv ? l.discountType : null,
        discountValue: dv,
        vatRate: normDecimal(l.vatRate) ?? defaultVat,
        ...(withCost ? { unitCost: cost(l.unitCost, l.hadCost), laborCost: cost(l.laborCost, l.hadCost) } : {}),
      };
    }),
    ...(workType ? workItemsBody(type === 'REVISION' ? en81 : [], tasks, lines) : { en81Items: [], customerTasks: [] }),
  });

  const save = async (): Promise<QuoteDetail | null> => {
    setError(null);
    try {
      const saved = initial ? await patch<QuoteDetail>(`/quotes/${initial.id}`, { ...body(), version: initial.version }) : await post<QuoteDetail>('/quotes', body());
      qc.setQueryData(['quote', saved.id], saved);
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      setDirty(false);
      if (!initial) dropDraft();
      return saved;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') void qc.invalidateQueries({ queryKey: ['quote', initial?.id] });
      setError(errorText(e));
      return null;
    }
  };

  const onSave = async () => {
    setBusy('save');
    const saved = await save();
    setBusy(null);
    if (!saved) return;
    toast.success(t('saved', { number: saved.displayNumber }));
    if (!initial) router.replace(`/quotes/${saved.id}`);
  };

  const doSend = async (id: string) => {
    setBusy('send');
    try {
      await post<QuoteDetail>(`/quotes/${id}/send`, { validityDays: Number(validityValue) });
      void qc.invalidateQueries({ queryKey: ['quotes'] });
      void qc.invalidateQueries({ queryKey: ['quote', id] });
      router.replace(`/quotes/${id}?sent=1`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  // Carinin SMS ayarı açıksa gönderim müşteriye SMS ile gider: önce hangi numaraya gideceği gösterilip onay alınır.
  const onSend = async () => {
    setBusy('send');
    let id: string;
    try {
      const saved = dirty || !initial ? await save() : initial;
      if (!saved) return;
      id = saved.id;
      const pre = await api<{ sms: boolean; phone: string | null }>(`/quotes/${id}/send-preview`);
      setSmsConfirm({ id, phone: pre.sms ? (pre.phone ?? '') : null, quote: saved });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const cancelSmsConfirm = () => {
    const id = smsConfirm?.id;
    setSmsConfirm(null);
    // Yeni teklif kaydedildi: tekrar kaydetmede ikinci taslak açılmasın diye taslağın sayfasına geçilir.
    if (!initial && id) router.replace(`/quotes/${id}`);
  };

  const unitOptions = QUOTE_UNITS.map((u) => (
    <option key={u} value={u}>
      {f.unit(u)}
    </option>
  ));

  const money = (key: string, label: string, value: string, onChange: (v: string) => void, extra?: { className?: string; required?: boolean; placeholder?: string }) => (
    <Field label={label} className={extra?.className} error={moneyInputError(value) ?? undefined}>
      {(id, d) => (
        <Input
          id={id}
          aria-describedby={d}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid(value, extra?.required) || moneyInputError(value) !== null}
          placeholder={extra?.placeholder ?? '0,00'}
          className="h-11 text-end tabular-nums sm:h-10"
          dir="ltr"
          data-key={key}
        />
      )}
    </Field>
  );

  const chosenCount = chosenElevators.length;
  const mainOpen = !customer || isOpen('main');
  const elevatorsOpen = chosenCount === 0 || isOpen('elevators');
  const termsOpen = generalInvalid || validityInvalid || isOpen('terms');
  const discountSummary = normDecimal(discountValue)
    ? t('summaryDiscount', { value: discountType === 'PERCENT' ? `%${discountValue}` : f.money(normDecimal(discountValue)!) })
    : t('summaryNoDiscount');
  const termsSummary = [discountSummary, withholding ? tw('tenths', { tenths: withholding }) : t('summaryNoWithholding'), t('summaryValidity', { days: validityValue })].join(' · ');
  const notesSummary = [note.trim() ? t('summaryNote') : t('summaryNoNote'), terms !== null && settings.data && terms !== settings.data.terms[type] ? t('summaryTermsEdited') : t('summaryTermsTemplate')].join(' · ');
  const mainSummary = [customer?.name, tt(type), title.trim() || null].filter(Boolean).join(' · ');
  const label = (text: string, node: ReactNode, className?: string) => (
    <label className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="text-[11px] font-medium text-muted sm:sr-only">{text}</span>
      {node}
    </label>
  );
  const numCls = 'h-10 w-full text-end tabular-nums';

  return (
    <div className="flex flex-col gap-5 pb-28">
      {savedDraft && (
        <Alert tone="warning">
          <div data-testid="quote-draft" className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 flex-1">{t('draftFound', { when: d.dateTime(savedDraft.at) })}</span>
            <Button size="sm" onClick={restoreDraft}>
              {t('draftRestore')}
            </Button>
            <Button size="sm" variant="ghost" onClick={dropDraft}>
              {t('draftDiscard')}
            </Button>
          </div>
        </Alert>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17.5rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* 1) Kime, ne için: kayıtlı taslakta kapalı gelir, başlıkta özet yazar. */}
          <FoldItem open={mainOpen} onToggle={() => toggleFold('main', mainOpen)}>
            <Card>
              <CardHeader icon={<FileText />} title={t('sectionMain')} description={mainOpen ? t('sectionMainHint') : mainSummary} />
              <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <span className="text-sm font-medium">{t('customer')}</span>
                  <CustomerPicker
                    value={customer}
                    onChange={(c) => {
                      touch();
                      setCustomer(c);
                      if (c) setWithholding(c.defaultWithholdingTenths ?? 0);
                      setBuildingId('');
                      setElevatorIds([]);
                      setLines((ls) => ls.filter((l) => !l.elevatorId));
                    }}
                  />
                  {customer && !customer.addVat && <p className="text-[13px] text-muted">{t('noVatCustomer')}</p>}
                </div>
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <span className="text-sm font-medium" id="quote-type">
                    {t('type')}
                  </span>
                  <div role="radiogroup" aria-labelledby="quote-type" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {QUOTE_TYPES.map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={type === k}
                        onClick={() => {
                          touch();
                          // Şablon şartlar elle değiştirilmediyse yeni tipin şablonuna geçer.
                          if (terms !== null && settings.data && terms === settings.data.terms[type]) setTerms(null);
                          if (k === 'MAINTENANCE' && type !== 'MAINTENANCE') {
                            const add = elevatorList.filter((e) => elevatorIds.includes(e.id) && !lineElevators.has(e.id)).map(elevatorLine);
                            setLines((ls) => [...ls, ...add]);
                          }
                          if (k !== 'MAINTENANCE' && type === 'MAINTENANCE') setElevatorIds([...lineElevators] as string[]);
                          setType(k);
                        }}
                        className={cn(
                          'min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors',
                          type === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-muted hover:text-ink',
                        )}
                      >
                        {tt(k)}
                      </button>
                    ))}
                  </div>
                </div>
                <Field label={t('title')} hint={t('titleHint')}>
                  {(id, d) => (
                    <Input
                      id={id}
                      aria-describedby={d}
                      value={title}
                      onChange={(e) => {
                        touch();
                        setTitle(e.target.value);
                      }}
                      maxLength={200}
                    />
                  )}
                </Field>
                {customer && (
                  <Field label={t('building')}>
                    {(id) => (
                      <Select
                        id={id}
                        value={buildingId}
                        onChange={(e) => {
                          touch();
                          setBuildingId(e.target.value);
                        }}
                      >
                        <option value="">{t('allBuildings')}</option>
                        {(buildings.data?.items ?? []).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </div>
            </Card>
          </FoldItem>

          {/* 2) Asansörler: seçim yapıldıysa kapanabilir, başlıkta kaç asansör seçili olduğu yazar. */}
          {customer && (
            <FoldItem open={elevatorsOpen} onToggle={() => toggleFold('elevators', elevatorsOpen)}>
              <Card>
                <CardHeader
                  icon={<ArrowUpDown />}
                  title={maintenance ? t('maintenanceElevators') : t('elevators')}
                  description={elevatorsOpen ? (maintenance ? t('maintenanceElevatorsHint') : t('elevatorsHint')) : t('summaryElevators', { count: chosenCount })}
                />
                {elevators.isLoading ? (
                  <p className="px-5 py-4 text-sm text-muted">{t('loading')}</p>
                ) : elevatorList.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 px-5 py-4 text-sm text-muted">
                    <p>{t('noElevators')}</p>
                    {can('building.create') && (
                      <Link href={`/customers/${customer.id}`} className="font-medium text-brand hover:underline">
                        {t('addBuildingElevator')}
                      </Link>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-line">
                    {elevatorList.map((e) => (
                      <li key={e.id}>
                        <label className="flex min-h-12 cursor-pointer items-center gap-3 px-5 py-2 hover:bg-canvas/60">
                          <Checkbox checked={elevatorChecked(e.id)} onChange={() => toggleElevator(e)} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{e.name}</span>
                            <span className="block truncate text-xs text-muted">
                              <span className="font-mono">{e.code}</span> · {e.building.name}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </FoldItem>
          )}

          {/* 3) Kalemler: her kalem tek satır; KDV, indirim, açıklama ve maliyet satıra dokununca açılır. */}
          <Card>
            <CardHeader
              icon={<ListOrdered />}
              title={t('lines')}
              description={maintenance ? t('linesHintMaintenance') : t('linesHint')}
              actions={
                withCost ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showCosts}
                    onClick={toggleCosts}
                    title={t('showCosts')}
                    className={cn(
                      // Telefonda kısa ad: açıklama başlığın yanında sıkışmasın (Cenk 20.12: düğmeler kartı uzatmasın).
                      'inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-colors max-sm:px-2.5',
                      showCosts ? 'border-warning/50 bg-warning-soft text-warning' : 'border-line text-muted hover:text-ink',
                    )}
                  >
                    <Lock className="size-3.5" aria-hidden />
                    <span className="max-sm:hidden">{t('showCosts')}</span>
                    <span className="sm:hidden">{t('showCostsShort')}</span>
                  </button>
                ) : undefined
              }
            />
            <div className="flex flex-col gap-3 p-3 sm:p-4">
              {lines.length > 0 && (
                <div aria-hidden className="hidden grid-cols-[1.25rem_minmax(0,1fr)_4rem_7.25rem_6.75rem_6.5rem_5rem] gap-x-2 px-2.5 text-[11px] font-semibold tracking-wide text-muted uppercase sm:grid">
                  <span />
                  <span>{t('colName')}</span>
                  <span className="text-end">{t('quantity')}</span>
                  <span>{t('unit')}</span>
                  <span className="text-end">{maintenance ? t('monthlyPrice') : t('unitPrice')}</span>
                  <span className="text-end">{t('lineNet')}</span>
                  <span />
                </div>
              )}
              {lines.length > 0 && (
                <ol className="flex flex-col gap-2">
                  {lines.map((l, i) => {
                    const tot = preview?.lines[i];
                    const bad = lineInvalid(l);
                    const costBad = withCost && (invalidMoney(l.unitCost) || invalidMoney(l.laborCost));
                    const detailBad =
                      invalidMoney(l.discountValue) ||
                      (l.discountType === 'PERCENT' && Number(normDecimal(l.discountValue) ?? 0) > 100) ||
                      invalid(l.vatRate, true) ||
                      Number(normDecimal(l.vatRate) ?? 0) > 100 ||
                      costBad;
                    const open = l.open || detailBad;
                    const extras = !!(normDecimal(l.discountValue) || l.description.trim());
                    return (
                      <li key={l.key} className={cn('rounded-xl border', bad ? 'border-danger/40 bg-danger-soft/30' : 'border-line')} aria-label={t('lineN', { n: i + 1, name: l.name || t('newLine') })}>
                        <div className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 p-2.5 sm:grid-cols-[1.25rem_minmax(0,1fr)_4rem_7.25rem_6.75rem_6.5rem_5rem]">
                          <span className="text-xs text-muted tabular-nums">{i + 1}.</span>
                          <div className="col-span-2 min-w-0 sm:col-span-1">
                            {l.elevatorId ? (
                              <p className="truncate text-sm font-medium">{l.name}</p>
                            ) : (
                              <Input
                                aria-label={t('lineName', { n: i + 1 })}
                                value={l.name}
                                onChange={(e) => setLine(l.key, { name: e.target.value })}
                                placeholder={t('lineNamePlaceholder')}
                                aria-invalid={!l.materialId && !l.name.trim()}
                                className="h-10 font-medium"
                              />
                            )}
                            {l.materialId && <p className="mt-0.5 truncate text-[11px] text-muted">{t('fromMaterial')}{l.materialCode ? ` · ${l.materialCode}` : ''}</p>}
                          </div>
                          <div className="order-last flex items-center justify-end">
                            <button
                              type="button"
                              onClick={() => setLine(l.key, { open: !l.open })}
                              aria-expanded={open}
                              aria-label={t('lineDetails', { n: i + 1 })}
                              title={t('lineDetailsTitle')}
                              className={cn('relative flex size-10 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink', open && 'text-brand')}
                            >
                              <ChevronDown className={cn('size-4.5 transition-transform', open && 'rotate-180')} aria-hidden />
                              {extras && !open && <span aria-hidden className="absolute end-2 top-2 size-1.5 rounded-full bg-brand" />}
                            </button>
                            <button
                              type="button"
                              aria-label={t('removeLine', { name: l.name || String(i + 1) })}
                              onClick={() => removeLine(l.key)}
                              className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </button>
                          </div>
                          <div className="col-span-3 grid grid-cols-[0.8fr_1.3fr_1.4fr] gap-2 sm:contents">
                            {label(
                              t('quantity'),
                              <Input data-line-qty={l.key} inputMode="decimal" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} aria-invalid={invalid(l.quantity, true)} className={numCls} dir="ltr" />,
                            )}
                            {label(
                              t('unit'),
                              <Select value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value as QuoteUnit })} className="h-10 w-full ps-2.5! pe-7!">
                                {unitOptions}
                              </Select>,
                            )}
                            {label(
                              l.elevatorId ? t('monthlyPrice') : t('unitPrice'),
                              <Input inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} aria-invalid={invalidMoney(l.unitPrice)} placeholder="0,00" className={numCls} dir="ltr" />,
                            )}
                          </div>
                          <p className="col-span-2 flex items-baseline justify-between ps-1 text-sm sm:col-span-1 sm:block sm:ps-0 sm:text-end">
                            <span className="text-muted sm:sr-only">{t('lineNet')}</span>
                            <span className="font-semibold tabular-nums">{tot ? f.money(tot.amount) : '—'}</span>
                          </p>
                        </div>
                        {open && (
                          <div className="grid gap-3 border-t border-line bg-canvas/40 p-3 sm:grid-cols-[6rem_9rem_8rem_minmax(0,1fr)] sm:rounded-b-xl">
                            <Field label={t('vatRate')}>
                              {(id) => <Input id={id} inputMode="decimal" value={l.vatRate} onChange={(e) => setLine(l.key, { vatRate: e.target.value })} aria-invalid={invalid(l.vatRate, true)} className={numCls} dir="ltr" />}
                            </Field>
                            <Field label={t('discountType')}>
                              {(id) => (
                                <Select id={id} value={l.discountType} onChange={(e) => setLine(l.key, { discountType: e.target.value as DiscountType })} className="h-10">
                                  <option value="PERCENT">{t('discountPercent')}</option>
                                  <option value="AMOUNT">{t('discountAmount')}</option>
                                </Select>
                              )}
                            </Field>
                            {money(`disc-${i}`, t('discount'), l.discountValue, (v) => setLine(l.key, { discountValue: v }))}
                            <Field label={t('description')}>
                              {(id) => <Textarea id={id} rows={1} value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} className="min-h-10" />}
                            </Field>
                            {withCost && (showCosts || costBad) && (
                              <div className="grid grid-cols-2 gap-3 rounded-lg border border-dashed border-warning/50 bg-warning-soft/30 p-2.5 sm:col-span-4 sm:grid-cols-4">
                                <p className="col-span-2 flex items-center gap-1.5 text-xs font-semibold text-warning sm:col-span-4">
                                  <Lock className="size-3.5" aria-hidden />
                                  {t('internalLine')}
                                </p>
                                {money(`cost-${i}`, t('unitCost'), l.unitCost, (v) => setLine(l.key, { unitCost: v }), { placeholder: l.materialId ? t('fromCard') : '0,00' })}
                                {money(`labor-${i}`, t('laborCost'), l.laborCost, (v) => setLine(l.key, { laborCost: v }))}
                                <p className="col-span-2 self-end pb-2 text-sm text-muted">
                                  {t('lineProfit')}: <span className={cn('font-medium tabular-nums', Number(tot?.profit ?? 0) < 0 ? 'text-danger' : 'text-ink')}>{tot?.profit ? f.money(tot.profit) : '—'}</span>
                                </p>
                              </div>
                            )}
                            {!l.elevatorId && (
                              <div className="sm:col-span-4">
                                <Button variant="ghost" className="h-9 px-2 text-[13px]" onClick={() => duplicateLine(l.key)}>
                                  <Copy className="size-4" aria-hidden />
                                  {t('duplicateLine')}
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
              {lines.length === 0 && <p className="px-1 text-sm text-muted">{maintenance ? t('emptyMaintenance') : t('empty')}</p>}
              <MaterialSearch
                label={t('addMaterial')}
                exclude={[]}
                allowRepeat
                closeOnPick
                onPick={(m, full) => {
                  touch();
                  // Eklenince imleç yeni kalemin miktar kutusuna geçer (ekran-masaustu-para-04).
                  const key = newKey();
                  setTimeout(() => {
                    const el = [...document.querySelectorAll<HTMLInputElement>(`[data-line-qty="${key}"]`)].find((x) => x.offsetParent !== null);
                    el?.focus();
                    el?.select();
                  }, 60);
                  setLines((ls) => [
                    ...ls,
                    {
                      key,
                      materialId: m.id,
                      materialCode: m.code,
                      elevatorId: null,
                      name: m.name,
                      description: '',
                      quantity: '1',
                      unit: m.unit,
                      unitPrice: moneyIn(full.salePrice, locale),
                      discountType: 'PERCENT',
                      discountValue: '',
                      vatRate: full.vatRate !== null && full.vatRate !== undefined ? plainIn(full.vatRate, locale) : defaultVat,
                      unitCost: '',
                      laborCost: '',
                      hadCost: false,
                      cardCost: withCost && full.purchasePrice !== null && full.purchasePrice !== undefined ? String(full.purchasePrice) : null,
                      open: false,
                    },
                  ]);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  className="h-11 sm:h-10"
                  onClick={() => {
                    touch();
                    setLines((ls) => [...ls, { key: newKey(), materialId: null, materialCode: null, elevatorId: null, name: t('labor'), description: '', quantity: '1', unit: 'HOUR', unitPrice: '', discountType: 'PERCENT', discountValue: '', vatRate: defaultVat, unitCost: '', laborCost: '', hadCost: false, cardCost: null, open: false }]);
                  }}
                >
                  <Clock className="size-4" aria-hidden />
                  {t('addLabor')}
                </Button>
                <Button
                  variant="secondary"
                  className="h-11 sm:h-10"
                  onClick={() => {
                    touch();
                    setLines((ls) => [...ls, { key: newKey(), materialId: null, materialCode: null, elevatorId: null, name: '', description: '', quantity: '1', unit: 'LUMP', unitPrice: '', discountType: 'PERCENT', discountValue: '', vatRate: defaultVat, unitCost: '', laborCost: '', hadCost: false, cardCost: null, open: false }]);
                  }}
                >
                  <PenLine className="size-4" aria-hidden />
                  {t('addFree')}
                </Button>
              </div>
            </div>
          </Card>

          {/* 3b) Revizyon/montaj: EN 81-20 tespitleri ve müşteriye ait işler */}
          {workType && customer && (
            <WorkItemsEditor
              showEn81={type === 'REVISION'}
              tasksOpenByDefault={type === 'INSTALLATION'}
              elevators={elevatorList.filter((e) => elevatorIds.includes(e.id))}
              lines={lines.map((l) => ({ key: l.key, name: l.name }))}
              en81={en81}
              setEn81={setEn81}
              tasks={tasks}
              setTasks={setTasks}
            />
          )}

          {/* 4) İndirim, tevkifat, geçerlilik: çoğu teklifte değişmez; kapalı gelir, başlıkta özet yazar. */}
          <FoldItem open={termsOpen} onToggle={() => toggleFold('terms', termsOpen)}>
            <Card>
              <CardHeader icon={<Percent />} title={t('sectionDiscount')} description={termsOpen ? t('sectionDiscountHint') : termsSummary} />
              <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
                <Field label={t('generalDiscountType')}>
                  {(id) => (
                    <Select
                      id={id}
                      value={discountType}
                      onChange={(e) => {
                        touch();
                        setDiscountType(e.target.value as DiscountType);
                      }}
                    >
                      <option value="PERCENT">{t('discountPercent')}</option>
                      <option value="AMOUNT">{t('discountAmount')}</option>
                    </Select>
                  )}
                </Field>
                {money('general-discount', t('generalDiscount'), discountValue, (v) => {
                  touch();
                  setDiscountValue(v);
                })}
                <Field label={t('withholding')} hint={t('withholdingHint')}>
                  {(id, d) => (
                    <Select
                      id={id}
                      aria-describedby={d}
                      value={withholding}
                      onChange={(e) => {
                        touch();
                        setWithholding(Number(e.target.value));
                      }}
                    >
                      {WITHHOLDING_TENTHS.map((w) => (
                        <option key={w} value={w}>
                          {w === 0 ? tw('none') : tw('tenths', { tenths: w })}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t('validityDays')} hint={t('validityHint')}>
                  {(id, d) => (
                    <Input
                      id={id}
                      aria-describedby={d}
                      inputMode="numeric"
                      value={validityValue}
                      aria-invalid={validityInvalid}
                      onChange={(e) => {
                        touch();
                        setValidity(e.target.value.replace(/\D/g, '').slice(0, 3));
                      }}
                      dir="ltr"
                      className="text-end tabular-nums"
                    />
                  )}
                </Field>
              </div>
            </Card>
          </FoldItem>

          {/* 5) Müşteriye not ve şartlar: şablondan gelir; kapalı gelir. */}
          <FoldItem open={isOpen('notes')} onToggle={() => toggleFold('notes', isOpen('notes'))}>
            <Card>
              <CardHeader icon={<ReceiptText />} title={t('sectionNotes')} description={isOpen('notes') ? t('sectionNotesHint') : notesSummary} />
              <div className="grid gap-4 p-4 sm:p-5">
                <Field label={t('note')} hint={t('noteHint')}>
                  {(id, d) => (
                    <Textarea
                      id={id}
                      aria-describedby={d}
                      rows={2}
                      value={note}
                      onChange={(e) => {
                        touch();
                        setNote(e.target.value);
                      }}
                    />
                  )}
                </Field>
                <Field label={t('terms')} hint={t('termsHint')}>
                  {(id, d) => (
                    <Textarea
                      id={id}
                      aria-describedby={d}
                      rows={4}
                      value={termsValue}
                      onChange={(e) => {
                        touch();
                        setTerms(e.target.value);
                      }}
                    />
                  )}
                </Field>
              </div>
            </Card>
          </FoldItem>
        </div>

        {/* Toplamlar geniş ekranda sağda sabit durur; telefonda en altta. Kalem yokken telefonda gizli: alttaki çubuk zaten genel toplamı gösterir. */}
        <Card className={cn('lg:sticky lg:top-20', lines.length === 0 && 'max-lg:hidden')}>
          <CardHeader icon={<Calculator />} title={t('totals')} />
          <div className="p-4 sm:p-5">
            {preview ? <QuoteTotals totals={preview} currency="TRY" addVat={addVat} withCost={withCost} /> : <p className="text-sm text-muted">—</p>}
          </div>
        </Card>
      </div>

      {freeMaintenance && prospect && <Alert tone="brand">{t('prospectFreeLines')}</Alert>}
      {error && <Alert>{error}</Alert>}

      <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
        <div className="flex items-center gap-3">
          <div className="me-auto min-w-0">
            <p className="text-xs text-muted">{t('grandTotal')}</p>
            <p className="truncate text-lg font-semibold tabular-nums" data-testid="grand-total">
              {preview ? f.money(preview.grandTotal) : '—'}
            </p>
            {reason && <p className="truncate text-[12px] text-muted">{reason}</p>}
          </div>
          <Button variant={can('quote.send') ? 'secondary' : 'primary'} className="h-12 px-5 text-base" disabled={!ready || (!dirty && !!initial)} loading={busy === 'save'} onClick={onSave}>
            {t('save')}
          </Button>
          {can('quote.send') && (
            <Button className="h-12 px-5 text-base" disabled={!ready || !!sendBlock} title={sendBlock ?? undefined} loading={busy === 'send'} onClick={onSend}>
              <Send className="size-4 rtl:-scale-x-100" aria-hidden />
              {t('send')}
            </Button>
          )}
        </div>
      </div>
      <Dialog
        open={!!smsConfirm}
        onOpenChange={(o) => !o && busy !== 'send' && cancelSmsConfirm()}
        title={t('smsConfirmTitle')}
        description={smsConfirm?.phone !== null && smsConfirm?.phone !== undefined ? t('smsConfirmText', { phone: smsConfirm.phone }) : t('sendConfirmText')}
        footer={
          <>
            <Button variant="secondary" onClick={cancelSmsConfirm} disabled={busy === 'send'}>
              {t('smsConfirmCancel')}
            </Button>
            <Button loading={busy === 'send'} onClick={() => smsConfirm && void doSend(smsConfirm.id).then(() => setSmsConfirm(null))}>
              {t('smsConfirmSend')}
            </Button>
          </>
        }
      >
        {smsConfirm && <QuoteAmountBox quote={smsConfirm.quote} label={t('sendSummary', { number: smsConfirm.quote.displayNumber, customer: smsConfirm.quote.customer.name })} />}
      </Dialog>
      {removing &&
        (() => {
          const linked = en81.filter((x) => x.lineKey === removing.key);
          const unlinked = en81.filter((x) => !x.lineKey || !lines.some((l) => l.key === x.lineKey));
          return (
            <Dialog
              open
              onOpenChange={(o) => !o && setRemoving(null)}
              title={t('removeLineTitle')}
              description={removing.name || undefined}
              footer={
                <>
                  <Button variant="secondary" onClick={() => setRemoving(null)}>
                    {tc('cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      dropLine(removing.key, outOfScope);
                      setRemoving(null);
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    {t('removeLineConfirm')}
                  </Button>
                </>
              }
            >
              <div className="flex flex-col gap-3 text-sm">
                {linked.length > 0 && <Alert tone="warning">{t('removeLineLinked', { count: linked.length })}</Alert>}
                {unlinked.length > 0 && (
                  <fieldset className="flex flex-col gap-1">
                    <legend className="mb-2 text-muted">{t('removeLineAsk')}</legend>
                    {unlinked.map((x) => (
                      <label key={x.key} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 hover:bg-canvas">
                        <Checkbox
                          checked={outOfScope.has(x.key)}
                          onChange={(e) =>
                            setOutOfScope((cur) => {
                              const next = new Set(cur);
                              if (e.target.checked) next.add(x.key);
                              else next.delete(x.key);
                              return next;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1">{x.title || tWork('freeItem')}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            </Dialog>
          );
        })()}
    </div>
  );
}
