'use client';
import type { Checklist, CheckResult } from '@artlift/shared';
import { Check, ChevronDown, Minus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/lib/cn';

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
      className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg border transition-colors', active ? style[value] : 'border-line bg-surface text-muted hover:bg-canvas')}
    >
      {icon[value]}
    </button>
  );
}

/** Sahada doldurulan kontrol listesi: madde başına uygun / uygun değil / yok; grup düğmeleri hepsini işaretler. */
export function ChecklistEditor({ checklist, answers, onChange }: { checklist: Checklist; answers: Record<string, CheckResult>; onChange: (a: Record<string, CheckResult>) => void }) {
  const t = useTranslations('field.checklist');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const setMany = (ids: string[], v: CheckResult) => onChange({ ...answers, ...Object.fromEntries(ids.map((id) => [id, v])) });

  return (
    <div className="flex flex-col gap-3">
      {checklist.map((g) => {
        const ids = g.items.map((i) => i.id);
        const done = ids.filter((id) => answers[id]).length;
        const open = !closed.has(g.id);
        return (
          <section key={g.id} className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex items-center gap-2 px-4 py-3">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setClosed((s) => (s.has(g.id) ? new Set([...s].filter((x) => x !== g.id)) : new Set([...s, g.id])))}
                className="flex min-w-0 flex-1 items-center gap-2 text-start"
              >
                <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', !open && '-rotate-90 rtl:rotate-90')} aria-hidden />
                <span className="min-w-0">
                  <span className="block font-semibold">{g.title}</span>
                  <span className={cn('block text-[13px]', done === ids.length ? 'text-success' : 'text-muted')}>{t('progress', { done, total: ids.length })}</span>
                </span>
              </button>
              <div className="flex gap-1.5" role="group" aria-label={t('groupAll', { group: g.title })}>
                {(['FAULT', 'OK', 'NA'] as const).map((v) => (
                  <ResultButton key={v} value={v} active={ids.every((id) => answers[id] === v)} onClick={() => setMany(ids, v)} label={t(`all.${v}`, { group: g.title })} />
                ))}
              </div>
            </div>
            {open && (
              <ul className="divide-y divide-line border-t border-line">
                {g.items.map((it) => (
                  <li key={it.id} className={cn('flex items-center gap-3 px-4 py-2', answers[it.id] === 'FAULT' && 'bg-danger/5')}>
                    <span className="min-w-0 flex-1 text-sm">{it.title}</span>
                    <div className="flex gap-1.5" role="group" aria-label={it.title}>
                      {(['FAULT', 'OK', 'NA'] as const).map((v) => (
                        <ResultButton key={v} value={v} active={answers[it.id] === v} onClick={() => setMany([it.id], v)} label={`${it.title}: ${t(`result.${v}`)}`} />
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

/** Ofiste salt okunur görünüm. */
export function ChecklistView({ checklist, answers }: { checklist: Checklist; answers: Record<string, CheckResult> }) {
  const t = useTranslations('field.checklist');
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {checklist.map((g) => (
        <section key={g.id}>
          <h3 className="mb-1.5 text-sm font-semibold">{g.title}</h3>
          <ul className="flex flex-col gap-1">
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
        </section>
      ))}
    </div>
  );
}
