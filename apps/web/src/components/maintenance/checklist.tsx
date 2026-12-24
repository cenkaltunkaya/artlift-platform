'use client';
import type { Checklist, CheckResult } from '@artlift/shared';
import { Check, ChevronDown, Minus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

const style: Record<CheckResult, string> = {
  OK: 'border-success bg-success text-white',
  FAULT: 'border-danger bg-danger text-white',
  NA: 'border-muted bg-muted text-surface',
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
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[0.8125rem]">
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
 * Ofiste salt okunur görünüm. Cenk 20.12: maddelerin hepsi açık yazınca sayfa çok uzuyordu; gruplar kapalı gelir,
 * başlıkta özet ("12/12 uygun", "1 uygun değil" kırmızı) görünür, biri açılınca diğeri kapanır.
 */
export function ChecklistView({ checklist, answers }: { checklist: Checklist; answers: Record<string, CheckResult> }) {
  const t = useTranslations('field.checklist');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="divide-y divide-line">
      {checklist.map((g) => {
        const res = g.items.map((it) => answers[it.id]);
        const faults = res.filter((r) => r === 'FAULT').length;
        const ok = res.filter((r) => r === 'OK').length;
        const na = res.filter((r) => r === 'NA').length;
        const isOpen = open === g.id;
        const bodyId = `chk-${g.id}`;
        return (
          <li key={g.id}>
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={bodyId}
              onClick={() => setOpen(isOpen ? null : g.id)}
              className={cn('flex min-h-12 w-full items-center gap-3 px-5 py-2.5 text-start hover:bg-canvas/60', isOpen && 'bg-brand-soft/40')}
            >
              <span className="min-w-0 flex-1 text-sm font-semibold">{g.title}</span>
              <span className="flex shrink-0 items-center gap-2 text-[0.8125rem] tabular-nums">
                {faults > 0 && <span className="font-medium text-danger">{t('faultCount', { count: faults })}</span>}
                <span className="text-muted">{na === g.items.length ? t('allNa') : t('okOf', { ok, total: g.items.length - na })}</span>
              </span>
              <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', isOpen && 'rotate-180 text-brand')} aria-hidden />
            </button>
            <ul id={bodyId} hidden={!isOpen} className="flex flex-col gap-1 px-5 pb-4 pt-1">
              {g.items.map((it) => {
                const r = answers[it.id];
                return (
                  <li key={it.id} className={cn('flex items-start gap-2 text-sm', r === 'FAULT' && 'font-medium text-danger')}>
                    <span className={cn('mt-0.5', r === 'OK' ? 'text-success' : r === 'FAULT' ? 'text-danger' : 'text-muted')} aria-label={r ? t(`result.${r}`) : t('unanswered')}>
                      {r === 'OK' ? <Check className="size-4" /> : r === 'FAULT' ? <X className="size-4" /> : <Minus className="size-4" />}
                    </span>
                    {it.title}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
