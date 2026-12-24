'use client';
import { Check, FileText, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Alert, Badge, Card, CardHeader } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { useDate } from '@/lib/format';
import type { FaultDetail, FaultQuote } from '@/lib/faults';
import type { PartRequestStatus } from '@artlift/shared';
import { QUOTE_STATUS_TONE } from '@/lib/status-tones';

type StepState = 'done' | 'current' | 'todo' | 'failed';
type Step = { key: string; state: StepState };

/**
 * Arızadaki parça/teklif sürecinin adım çizgisi (19.12.2026, Cenk):
 * Talep / Teklif hazırlanıyor → Müşteriye gönderildi → Onaylandı (ya da Reddedildi / Süresi doldu).
 */
export function PartsSteps({ steps }: { steps: Step[] }) {
  const t = useTranslations('faults.partsFlow.steps');
  return (
    <ol className="flex items-start gap-1" data-testid="parts-steps">
      {steps.map((s, i) => (
        <li key={s.key} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center" aria-current={s.state === 'current' ? 'step' : undefined}>
          <span className="flex w-full items-center">
            <span className={cn('h-0.5 flex-1', i === 0 ? 'opacity-0' : s.state === 'todo' ? 'bg-line' : 'bg-success')} />
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold',
                s.state === 'done' && 'border-success bg-success text-white',
                s.state === 'current' && 'border-warning bg-warning-soft text-warning',
                s.state === 'todo' && 'border-line text-muted',
                s.state === 'failed' && 'border-danger bg-danger text-white',
              )}
            >
              {s.state === 'done' ? <Check className="size-3.5" aria-hidden /> : s.state === 'failed' ? <X className="size-3.5" aria-hidden /> : i + 1}
            </span>
            <span className={cn('h-0.5 flex-1', i === steps.length - 1 ? 'opacity-0' : steps[i + 1]!.state === 'todo' ? 'bg-line' : 'bg-success')} />
          </span>
          <span className={cn('text-xs leading-tight', s.state === 'todo' ? 'text-muted' : s.state === 'failed' ? 'text-danger' : s.state === 'current' ? 'font-medium text-warning' : 'text-ink')}>
            {t(s.key)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Teknisyenin parça talebinin adımları; geri çekilen/iptal edilen talepte adım gösterilmez. */
export function requestSteps(status: PartRequestStatus): Step[] | null {
  switch (status) {
    case 'AWAITING_PRICE':
      return [{ key: 'request', state: 'done' }, { key: 'sent', state: 'current' }, { key: 'decision', state: 'todo' }];
    case 'QUOTED':
      return [{ key: 'request', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'decision', state: 'current' }];
    case 'APPROVED':
    case 'INSTALLED':
      return [{ key: 'request', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'approved', state: 'done' }];
    case 'REJECTED':
      return [{ key: 'request', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'rejected', state: 'failed' }];
    default:
      return null;
  }
}

/** Ofisin arızadan açtığı teklifin adımları. */
export function quoteSteps(status: FaultQuote['status']): Step[] | null {
  switch (status) {
    case 'DRAFT':
      return [{ key: 'preparing', state: 'current' }, { key: 'sent', state: 'todo' }, { key: 'decision', state: 'todo' }];
    case 'SENT':
      return [{ key: 'prepared', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'decision', state: 'current' }];
    case 'APPROVED':
    case 'CONVERTED':
      return [{ key: 'prepared', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'approved', state: 'done' }];
    case 'REJECTED':
      return [{ key: 'prepared', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'rejected', state: 'failed' }];
    case 'EXPIRED':
      return [{ key: 'prepared', state: 'done' }, { key: 'sent', state: 'done' }, { key: 'expired', state: 'failed' }];
    default:
      return null;
  }
}

const partsText = (parts: { name: string; quantity: number }[]) => parts.map((p) => `${p.name} × ${p.quantity}`).join(', ');

/**
 * Arızadan doğrudan açılan teklifler (parça talebine bağlı olmayanlar). Teknisyen fiyat görmez (sunucu da
 * fiyatsız döner); ofiste teklif numarası teklifi açar. Onaylanınca yeşil kutu: "değişimini yapabilirsiniz".
 */
export function FaultQuotesCard({ f, linkQuotes }: { f: FaultDetail; linkQuotes: boolean }) {
  const t = useTranslations('faults.partsFlow');
  const ts = useTranslations('quotes.status');
  const d = useDate();
  const quotes = f.faultQuotes ?? [];
  if (!quotes.length) return null;
  const open = f.status !== 'RESOLVED' && f.status !== 'CANCELLED';
  return (
    <Card>
      <CardHeader icon={<FileText />} title={t('title')} />
      <ul className="divide-y divide-line">
        {quotes.map((q) => {
          const steps = quoteSteps(q.status);
          return (
            <li key={q.id} className="flex flex-col gap-2.5 px-5 py-3.5" data-testid="fault-quote">
              <div className="flex flex-wrap items-center gap-2">
                {linkQuotes ? (
                  <Link href={`/quotes/${q.id}`} className="font-mono tap-44 text-sm font-medium text-brand hover:underline">
                    {q.number}
                  </Link>
                ) : (
                  <span className="font-mono text-sm font-medium">{q.number}</span>
                )}
                <Badge tone={QUOTE_STATUS_TONE[q.status]}>{ts(q.status)}</Badge>
                <span className="text-[0.8125rem] text-muted">{d.dateTime(q.decidedAt ?? q.sentAt ?? q.createdAt)}</span>
              </div>
              {q.parts.length > 0 && <p className="text-sm">{partsText(q.parts)}</p>}
              {steps && <PartsSteps steps={steps} />}
              {q.status === 'APPROVED' && open && (
                <Alert tone="success">
                  {q.parts.length ? t('approvedBox', { number: q.number, parts: partsText(q.parts) }) : t('approvedBoxNoParts', { number: q.number })}
                </Alert>
              )}
              {q.status === 'REJECTED' && open && <Alert tone="danger">{t('rejectedBox', { number: q.number })}</Alert>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
