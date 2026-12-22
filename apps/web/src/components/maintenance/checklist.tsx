'use client';
import type { Checklist, CheckResult } from '@artlift/shared';
import { Check, ChevronDown, ListChecks, Minus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { cn } from '@/lib/cn';
import { FoldItem } from '@/components/ui/accordion';
import { AccordionChevron, Card, CardHeader } from '@/components/ui/misc';

const style: Record<CheckResult, string> = {
  OK: 'border-success bg-success text-white',
  FAULT: 'border-danger bg-danger text-white',
  NA: 'border-muted bg-muted text-white',
};
const icon: Record<CheckResult, React.ReactNode> = { OK: <Check className="size-4" />, FAULT: <X className="size-4" />, NA: <Minus className="size-4" /> };

function ResultButton({ value, active, onClick, label }: { value: CheckResult; active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg border transition-[background-color,transform] active:scale-95', active ? style[value] : 'border-line bg-surface text-muted hover:bg-canvas')}
    >
      {icon[value]}
    </button>
  );
}

/**
 * Sahada doldurulan kontrol listesi: madde başına uygun / uygun değil / yok; grup düğmeleri hepsini işaretler.
 * 31. tur (kullanıcı denemesi, 56 madde ≈ 8 ekran kaydırma): tamamlanan grup kendiliğinden kapanır ve özetini gösterir
 * ("7/7 · 1 uygun değil"); taslaktan dönünce bitmiş gruplar kapalı gelir. `reveal` verilen maddeyi açıp ona kaydırır.
 */
export function ChecklistEditor({
  checklist,
  answers,
  onChange,
  reveal,
}: {
  checklist: Checklist;
  answers: Record<string, CheckResult>;
  onChange: (a: Record<string, CheckResult>) => void;
  reveal?: { id: string; n: number } | null;
}) {
  const t = useTranslations('field.checklist');
  const complete = (g: Checklist[number], a: Record<string, CheckResult>) => g.items.every((i) => a[i.id]);
  // Yalnız sıradaki (ilk eksik) grup açık gelir; diğerleri başlık + özet olarak durur ve dokununca açılır.
  const [closed, setClosed] = useState<Set<string>>(() => {
    const current = checklist.find((g) => !complete(g, answers));
    return new Set(checklist.filter((g) => g.id !== current?.id).map((g) => g.id));
  });
  const setMany = (g: Checklist[number], ids: string[], v: CheckResult) => {
    const next = { ...answers, ...Object.fromEntries(ids.map((id) => [id, v])) };
    // Grup bu dokunuşla tamamlandıysa kapanır ve sıradaki eksik grup açılır; usta kaydırmadan ilerler.
    if (!complete(g, answers) && complete(g, next)) {
      const after = checklist.slice(checklist.indexOf(g) + 1).find((x) => !complete(x, next)) ?? checklist.find((x) => !complete(x, next));
      setClosed((s) => new Set([...s, g.id].filter((x) => x !== after?.id)));
    }
    onChange(next);
  };

  useEffect(() => {
    if (!reveal) return;
    const g = checklist.find((x) => x.items.some((i) => i.id === reveal.id));
    if (!g) return;
    setClosed((s) => new Set([...s].filter((x) => x !== g.id)));
    requestAnimationFrame(() => document.getElementById(`chk-${reveal.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }, [reveal, checklist]);

  return (
    <div className="flex flex-col gap-3">
      {checklist.map((g) => {
        const ids = g.items.map((i) => i.id);
        const done = ids.filter((id) => answers[id]).length;
        const faults = ids.filter((id) => answers[id] === 'FAULT').length;
        const allNa = done === ids.length && ids.every((id) => answers[id] === 'NA');
        const full = done === ids.length;
        const open = !closed.has(g.id);
        return (
          <section key={g.id} className={cn('overflow-hidden rounded-xl border bg-surface', full ? (faults ? 'border-danger/30' : 'border-success/30') : 'border-line')}>
            <div className="flex items-center gap-2 px-3 py-3 sm:px-4">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setClosed((s) => (s.has(g.id) ? new Set([...s].filter((x) => x !== g.id)) : new Set([...s, g.id])))}
                className="flex min-w-0 flex-1 items-center gap-2 text-start"
              >
                <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', !open && '-rotate-90 rtl:rotate-90')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-semibold">
                    {full && !faults && <Check className="size-4 shrink-0 text-success" aria-hidden />}
                    <span className="min-w-0">{g.title}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px]">
                    <span className={cn('tabular-nums', full ? 'font-medium text-success' : 'text-muted')}>{allNa ? t('allNa') : t('progress', { done, total: ids.length })}</span>
                    {faults > 0 && <span className="font-medium text-danger">· {t('faultCount', { count: faults })}</span>}
                  </span>
                  {!full && (
                    <span aria-hidden className="mt-1.5 block h-1 max-w-40 overflow-hidden rounded-full bg-canvas">
                      <span className="block h-full rounded-full bg-success transition-[inline-size]" style={{ inlineSize: `${(done / Math.max(ids.length, 1)) * 100}%` }} />
                    </span>
                  )}
                </span>
              </button>
              <div className="flex gap-1.5" role="group" aria-label={t('groupAll', { group: g.title })}>
                {(['FAULT', 'OK', 'NA'] as const).map((v) => (
                  <ResultButton key={v} value={v} active={ids.every((id) => answers[id] === v)} onClick={() => setMany(g, ids, v)} label={t(`all.${v}`, { group: g.title })} />
                ))}
              </div>
            </div>
            {open && (
              <ul className="divide-y divide-line border-t border-line">
                {g.items.map((it) => (
                  <li
                    key={it.id}
                    id={`chk-${it.id}`}
                    className={cn('flex scroll-mt-24 items-center gap-3 px-3 py-2 sm:px-4', answers[it.id] === 'FAULT' && 'bg-danger/5', !answers[it.id] && reveal?.id === it.id && 'bg-warning-soft')}
                  >
                    <span className="min-w-0 flex-1 text-sm">{it.title}</span>
                    <div className="flex gap-1.5" role="group" aria-label={it.title}>
                      {(['FAULT', 'OK', 'NA'] as const).map((v) => (
                        <ResultButton key={v} value={v} active={answers[it.id] === v} onClick={() => setMany(g, [it.id], v)} label={`${it.title}: ${t(`result.${v}`)}`} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/**
 * Ofiste salt okunur görünüm (Cenk 22.12: "bütün maddeler açık, sayfa çok uzuyor"). Gruplar tek açık akordeondur:
 * başlıkta grubun durumu (uygun / kaç madde uygun değil) görünür, uygun olmayan madde içeren grup kırmızı işaretlenir.
 */
export function ChecklistView({ checklist, answers }: { checklist: Checklist; answers: Record<string, CheckResult> }) {
  const t = useTranslations('field.checklist');
  const [openId, setOpenId] = useState<string | null>(null);
  const baseId = useId();
  return (
    <div className="flex flex-col gap-2" data-testid="checklist-view">
      {checklist.map((g, gi) => {
        const ids = g.items.map((i) => i.id);
        const faults = ids.filter((id) => answers[id] === 'FAULT').length;
        const ok = ids.filter((id) => answers[id] === 'OK').length;
        const done = ids.filter((id) => answers[id]).length;
        const allNa = done === ids.length && ids.every((id) => answers[id] === 'NA');
        const open = openId === g.id;
        const bodyId = `${baseId}-${gi}`;
        return (
          <section
            key={g.id}
            data-open={open || undefined}
            data-fault={faults > 0 || undefined}
            className={cn('acc-section overflow-hidden rounded-lg border', faults ? 'border-danger/40' : open ? 'border-brand/50' : 'border-line')}
          >
            <h3>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={() => setOpenId(open ? null : g.id)}
                className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-4"
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-full',
                    faults ? 'bg-danger-soft text-danger' : done === ids.length && !allNa ? 'bg-success-soft text-success' : 'bg-canvas text-muted',
                  )}
                >
                  {faults ? <X className="size-4" /> : done === ids.length && !allNa ? <Check className="size-4" /> : <Minus className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold break-words">{g.title}</span>
                  <span className={cn('block text-[13px]', faults ? 'font-medium text-danger' : 'text-muted')}>
                    {faults ? t('faultCount', { count: faults }) : allNa ? t('allNa') : t('okOf', { ok, total: ids.length })}
                  </span>
                </span>
                <AccordionChevron open={open} />
              </button>
            </h3>
            <ul id={bodyId} className="acc-body flex flex-col gap-1 border-t border-line px-3 py-2.5 sm:px-4">
              {g.items.map((it) => {
                const r = answers[it.id];
                return (
                  <li key={it.id} className={cn('flex items-start gap-2 text-sm', r === 'FAULT' && 'font-medium text-danger')}>
                    <span className={cn('mt-0.5', r === 'OK' ? 'text-success' : r === 'FAULT' ? 'text-danger' : 'text-muted')} aria-label={r ? t(`result.${r}`) : t('unanswered')}>
                      {r === 'OK' ? <Check className="size-4" /> : r === 'FAULT' ? <X className="size-4" /> : <Minus className="size-4" />}
                    </span>
                    <span className="min-w-0 break-words">{it.title}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Kontrol listesi kartı: kapalı gelir, başlıkta özet ("Tüm maddeler uygun" / "2 madde uygun değil"). */
export function ChecklistCard({ checklist, answers }: { checklist: Checklist; answers: Record<string, CheckResult> }) {
  const t = useTranslations('field.checklist');
  const tm = useTranslations('maintenance');
  const [open, setOpen] = useState(false);
  const id = useId();
  const all = checklist.flatMap((g) => g.items.map((i) => i.id));
  const faults = all.filter((x) => answers[x] === 'FAULT').length;
  const missing = all.filter((x) => !answers[x]).length;
  const summary = faults ? (
    <span className="font-medium text-danger">{t('summaryFaults', { count: faults })}</span>
  ) : missing ? (
    <span>{t('summaryUnanswered', { count: missing })}</span>
  ) : (
    <span className="font-medium text-success">{t('summaryAllOk')}</span>
  );
  return (
    <FoldItem open={open} onToggle={() => setOpen((v) => !v)} id={id}>
      <Card data-testid="checklist-card">
        <CardHeader icon={<ListChecks />} title={tm('checklist')} description={summary} summary={summary} />
        <div className="p-3 sm:p-4">
          <ChecklistView checklist={checklist} answers={answers} />
        </div>
      </Card>
    </FoldItem>
  );
}
