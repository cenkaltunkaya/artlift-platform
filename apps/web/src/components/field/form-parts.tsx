'use client';
import { useHideTabBar } from '@/lib/immersive';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, Camera, CheckCircle2, Minus, PencilLine, Phone, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useRef, useState } from 'react';
import { toast } from 'sonner';
import { SignaturePad } from '@/components/maintenance/signature-pad';
import { FieldListTag } from '@/components/stock/badges';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatPhone, useDate } from '@/lib/format';
import { compressImage, type Draft } from '@/lib/maintenance';
import type { PartWarranty } from '@/lib/part-requests';
import { toNumber, useStockFormat, type PartOption } from '@/lib/stock';

export const PHOTO_MAX = 3;
/** "Yönetici bilgilendirme" kartının id'si: Tamamla çubuğundaki açıklama buraya indirir. */
export const MANAGER_CARD_ID = 'field-manager';
type Props = { draft: Draft; update: (patch: Partial<Draft>) => void };

/**
 * Kullanılan parçalar. Parça listeden seçilir (aracımdakiler önce, "araçta: N"; sonra "Bakım" etiketliler); dokununca 1 eklenir,
 * miktar −/+ ile değişir. Listede olmayan parça elle yazılabilir (stoktan düşmez, ofiste "kayıtsız parça").
 * Çekim yoksa liste gelmez; elle yazma açılır ve taslak telefonda kalır.
 * `elevatorId` verilirse bu asansörde garantisi süren parçalar listede ve seçilince işaretlenir (urun-19; yalnız uyarı, engellemez).
 */
export function PartsCard({
  draft,
  update,
  title,
  hint,
  elevatorId,
}: {
  draft: Pick<Draft, 'parts'>;
  update: (patch: Pick<Draft, 'parts'>) => void;
  /** Başlık ve açıklama (acil parça talebinde farklı metin) */
  title?: string;
  hint?: string;
  elevatorId?: string | null;
}) {
  const t = useTranslations('field.form');
  const f = useStockFormat();
  const d = useDate();
  // Asansör kartındaki "Garantisi süren parçalar" ile aynı veri; gelmezse (çekim yok) uyarı sessizce atlanır.
  const warranties = useQuery({
    queryKey: ['elevator', elevatorId, 'part-warranties'],
    queryFn: () => api<{ items: PartWarranty[] }>(`/elevators/${elevatorId}/part-warranties`),
    enabled: !!elevatorId,
    retry: false,
    staleTime: 60_000,
  });
  const underWarranty = new Map((elevatorId ? (warranties.data?.items ?? []) : []).map((w) => [w.materialId, w]));
  const warrantyOf = (materialId: string | null | undefined) => (materialId ? underWarranty.get(materialId) : undefined);
  const [q, setQ] = useState('');
  const [manual, setManual] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const query = useDeferredValue(q.trim());
  const options = useQuery({
    queryKey: ['stock-parts', query],
    queryFn: () =>
      api<{ depot: { name: string } | null; items: PartOption[] }>(
        `/stock/parts?limit=20${query ? `&q=${encodeURIComponent(query)}` : ''}`,
      ),
    retry: false,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const offline = options.isError && !options.data;
  const showManual = manual || offline;

  const setParts = (parts: Draft['parts']) => update({ parts });
  const changeQty = (i: number, next: number) => {
    const qn = Math.round(next * 1000) / 1000;
    if (qn <= 0) return setParts(draft.parts.filter((_, j) => j !== i));
    setParts(draft.parts.map((p, j) => (j === i ? { ...p, quantity: qn } : p)));
  };
  const pick = (o: PartOption) => {
    const i = draft.parts.findIndex((p) => p.materialId === o.id);
    if (i >= 0) changeQty(i, draft.parts[i]!.quantity + 1);
    else setParts([...draft.parts, { materialId: o.id, name: o.name, quantity: 1, unit: o.unit }]);
    setQ('');
  };
  const addManual = () => {
    const n = toNumber(qty);
    if (!name.trim() || !(n > 0)) return;
    setParts([...draft.parts, { materialId: null, name: name.trim(), quantity: n, unit: null }]);
    setName('');
    setQty('1');
    setManual(false);
  };

  return (
    <Card>
      <CardHeader title={title ?? t('parts')} description={hint ?? t('partsHint')} />
      <div className="flex flex-col gap-3 p-4">
        {draft.parts.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {draft.parts.map((p, i) => {
              const w = warrantyOf(p.materialId);
              return (
              <li key={`${p.materialId ?? 'm'}-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block font-medium">{p.name}</span>
                  {!p.materialId && <span className="text-xs text-warning">{t('manualPart')}</span>}
                </span>
                <span className="flex items-center gap-1">
                  <Button
                    variant="secondary"
                    className="size-11 px-0"
                    aria-label={t('decrease', { name: p.name })}
                    onClick={() => changeQty(i, p.quantity - 1)}
                  >
                    <Minus className="size-4" aria-hidden />
                  </Button>
                  <Input
                    aria-label={t('quantityOf', { name: p.name })}
                    inputMode="decimal"
                    defaultValue={f.qty(p.quantity)}
                    key={p.quantity}
                    onBlur={(e) => {
                      const n = toNumber(e.target.value);
                      if (n > 0) changeQty(i, n);
                      else e.target.value = f.qty(p.quantity);
                    }}
                    className="h-11 w-16! text-center tabular-nums"
                  />
                  <Button
                    variant="secondary"
                    className="size-11 px-0"
                    aria-label={t('increase', { name: p.name })}
                    onClick={() => changeQty(i, p.quantity + 1)}
                  >
                    <Plus className="size-4" aria-hidden />
                  </Button>
                  <span className="w-12 text-sm text-muted">{p.unit ? f.unit(p.unit) : ''}</span>
                  <Button
                    variant="ghost"
                    className="size-11 px-0"
                    aria-label={t('removePart', { name: p.name })}
                    onClick={() => setParts(draft.parts.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </span>
                {w && (
                  <p className="flex basis-full items-start gap-1.5 text-[13px] font-medium text-warning" role="status" data-testid="part-under-warranty">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {t('underWarranty', { usedOn: d.date(w.usedOn), until: d.date(w.warrantyUntil) })}
                  </p>
                )}
              </li>
              );
            })}
          </ul>
        )}

        {offline && <Alert tone="warning">{t('partsOffline')}</Alert>}
        {!offline && (
          <>
            <div className="relative">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <Input
                type="search"
                value={q}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                  setQ(e.target.value);
                  setOpen(true);
                }}
                placeholder={t('searchPart')}
                aria-label={t('searchPart')}
                className="h-12 ps-9"
                autoComplete="off"
              />
            </div>
            {open && options.data && (
              <>
                <ul
                  className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line"
                  aria-label={t('partOptions')}
                >
                  {options.data.items.length === 0 ? (
                    <li className="px-3 py-3 text-sm text-muted">{t('noPartFound')}</li>
                  ) : (
                    options.data.items.map((o) => (
                      <li key={o.id}>
                        <button
                          type="button"
                          onClick={() => pick(o)}
                          className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-start active:bg-canvas"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate font-medium">{o.name}</span>
                              {o.showInField && <FieldListTag className="shrink-0" />}
                              {warrantyOf(o.id) && (
                                <Badge tone="warning" className="shrink-0">
                                  {t('warrantyTag')}
                                </Badge>
                              )}
                            </span>
                            <span className="block truncate text-xs text-muted">
                              {[o.code, o.brand].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          {o.inMyStock ? (
                            <Badge tone="success">
                              {t('inVehicle', { qty: f.qtyUnit(o.myQuantity, o.unit) })}
                            </Badge>
                          ) : (
                            o.myQuantity !== null && (
                              <span className="text-xs text-muted">{t('notInVehicle')}</span>
                            )
                          )}
                          <Plus className="size-5 shrink-0 text-brand" aria-hidden />
                        </button>
                      </li>
                    ))
                  )}
                </ul>
                <Button variant="secondary" size="touch" onClick={() => setOpen(false)}>
                  {t('partsDone')}
                </Button>
              </>
            )}
          </>
        )}

        {showManual ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-dashed border-line p-3"
            // Kullanıcı denemesi (teknisyen-hakan): elle yazılan parça "+"ya basılmadan form kapatılınca sessizce
            // kayboluyordu. Kutudan çıkılınca (başka alana/düğmeye dokununca) yazılan parça kendiliğinden eklenir.
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) addManual();
            }}
          >
            <p className="text-[0.8125rem] text-muted">{t('manualHint')}</p>
            <div className="flex gap-2">
              <Input
                aria-label={t('partName')}
                placeholder={t('partName')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addManual();
                  }
                }}
                className="h-12 flex-1"
              />
              <Input
                aria-label={t('partQty')}
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="h-12 w-20!"
              />
              <Button
                variant="secondary"
                size="lg"
                disabled={!name.trim() || !(toNumber(qty) > 0)}
                onClick={addManual}
              >
                <Plus className="size-4" aria-hidden />
                {t('addPart')}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" size="touch" className="self-start" onClick={() => setManual(true)}>
            <PencilLine className="size-4" aria-hidden />
            {t('notInList')}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function PhotosCard({
  draft,
  update,
  storageFull,
}: {
  draft: Pick<Draft, 'photos'>;
  update: (patch: Pick<Draft, 'photos'>) => void;
  storageFull: boolean;
}) {
  const t = useTranslations('field.form');
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const f of [...files].slice(0, PHOTO_MAX - draft.photos.length)) {
      try {
        next.push(await compressImage(f));
      } catch {
        toast.error(t('photoError'));
      }
    }
    update({ photos: [...draft.photos, ...next] });
    if (input.current) input.current.value = '';
  };
  return (
    <Card>
      <CardHeader title={t('photos', { max: PHOTO_MAX })} />
      <div className="flex flex-col gap-3 p-4">
        {draft.photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {draft.photos.map((p, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p} alt={t('photoAlt', { n: i + 1 })} className="aspect-square w-full rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label={t('removePhoto', { n: i + 1 })}
                  onClick={() => update({ photos: draft.photos.filter((_, j) => j !== i) })}
                  className="absolute end-1 top-1 flex size-7 items-center justify-center rounded-full bg-night/70 text-white"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <input ref={input} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => void add(e.target.files)} />
        <Button variant="secondary" disabled={draft.photos.length >= PHOTO_MAX} onClick={() => input.current?.click()}>
          <Camera className="size-4" aria-hidden />
          {t('addPhoto')}
        </Button>
        {storageFull && <Alert tone="warning">{t('storageFull')}</Alert>}
      </div>
    </Card>
  );
}

export function NoteCard({ draft, update }: Props) {
  const t = useTranslations('field.form');
  return (
    <Card className="p-4">
      <Field label={t('note')}>{(id) => <Textarea id={id} rows={3} value={draft.note} placeholder={t('notePlaceholder')} onChange={(e) => update({ note: e.target.value })} />}</Field>
    </Card>
  );
}

/**
 * Yönetici bilgilendirme (zorunlu) ve isteğe bağlı imza. İmza yoksa sunucu yöneticiye
 * forma bağlantıyla SMS gönderir (proje sahibinin kararı, 09.12.2026).
 */
export function ManagerCard({ draft, update, manager }: Props & { manager: { name: string | null; phone: string | null } }) {
  const t = useTranslations('field.form');
  return (
    <Card id={MANAGER_CARD_ID} className="scroll-mt-20">
      <CardHeader title={t('manager')} description={t('managerHint')} />
      <div className="flex flex-col gap-4 p-4">
        {manager.phone ? (
          <a href={`tel:${manager.phone}`} className="flex h-12 items-center justify-center gap-2 rounded-lg border border-line font-medium text-brand" dir="ltr">
            <Phone className="size-4" aria-hidden />
            {manager.name ? `${manager.name} · ` : ''}
            {formatPhone(manager.phone)}
          </a>
        ) : (
          <p className="text-sm text-muted">{t('noManagerPhone')}</p>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={draft.managerInformed}
          onClick={() => update({ managerInformed: !draft.managerInformed })}
          className={cn(
            'flex min-h-12 items-center gap-3 rounded-lg border px-4 py-2 text-start font-medium transition-colors',
            draft.managerInformed ? 'border-success bg-success-soft text-success' : 'border-warning/50 bg-warning-soft text-ink',
          )}
        >
          <CheckCircle2 className={cn('size-5 shrink-0', draft.managerInformed ? 'text-success' : 'text-muted')} aria-hidden />
          {t('managerInformed')}
        </button>
        <div className="border-t border-line pt-4">
          <p className="mb-2 text-sm font-medium">{t('signatureOptional')}</p>
          <SignaturePad value={draft.signature} onChange={(signature) => update({ signature })} label={t('signature')} />
          {draft.signature ? (
            <Field label={t('signerName')}>{(id) => <Input id={id} value={draft.signerName} onChange={(e) => update({ signerName: e.target.value })} autoComplete="off" />}</Field>
          ) : (
            <p className="text-[0.8125rem] text-muted">{t('unsignedSms')}</p>
          )}
        </div>
      </div>
    </Card>
  );
}

/** Taslak doğrulaması: yönetici bilgilendirilmeli; imza atıldıysa ad soyad gerekli. */
export const managerReady = (d: Draft) => d.managerInformed && (!d.signature || d.signerName.trim().length >= 2);

/** Ekranın altına sabit "Tamamla" çubuğu. */
export function CompleteBar({
  ready,
  busy,
  hint,
  onComplete,
  label,
  hintTarget,
}: {
  ready: boolean;
  busy: boolean;
  hint: string;
  onComplete: () => void;
  label?: string;
  /** Eksik olan bölümün id'si: açıklamaya dokununca ekran oraya iner (ekran-telefon-07: uzun formda aramak gerekmesin). */
  hintTarget?: string;
}) {
  const t = useTranslations('field.form');
  // Form doldurulurken telefonun alt menü çubuğu gizlenir; açıklama tek satır (ekran-telefon-05).
  useHideTabBar();
  return (
    <div className="fixed inset-x-0 bottom-(--tabbar-h) z-20 border-t border-line bg-surface px-4 py-3 backdrop-blur ps-[calc(var(--side-w)+1rem)] flex flex-col items-center [&>*]:w-full [&>*]:max-w-(--page-w)">
      <div className="flex flex-col gap-1.5">
        {!ready &&
          (hintTarget ? (
            <button
              type="button"
              data-compact
              title={hint}
              onClick={() => document.getElementById(hintTarget)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="flex min-w-0 items-center justify-center gap-1 text-[0.8125rem] font-medium text-brand"
            >
              <span className="truncate">{hint}</span>
              <ArrowDown className="size-3.5 shrink-0" aria-hidden />
            </button>
          ) : (
            <p className="truncate text-center text-[0.8125rem] text-muted" title={hint}>{hint}</p>
          ))}
        <Button size="lg" className="w-full" disabled={!ready} loading={busy} onClick={onComplete}>
          <CheckCircle2 className="size-5" aria-hidden />
          {label ?? t('complete')}
        </Button>
      </div>
    </div>
  );
}
