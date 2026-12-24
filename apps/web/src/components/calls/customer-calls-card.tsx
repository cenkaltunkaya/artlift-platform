'use client';
import { useQuery } from '@tanstack/react-query';
import { PhoneCall, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { CallNoteDialog } from '@/components/calls/call-note-dialog';
import { CallNoteRow } from '@/components/calls/call-note-row';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { api } from '@/lib/api';
import type { CallNoteList } from '@/lib/calls';
import { useDate } from '@/lib/format';
import { useCan } from '@/lib/session';

const SHOWN = 5;

/** Cari kartında son görüşme notları + "Not yaz" (20.12.2026). Geri dönülecek açık not varsa özette sayılır. */
export function CustomerCallsCard({ customerId, customerName, phone }: { customerId: string; customerName: string; phone?: string | null }) {
  const t = useTranslations('calls');
  const can = useCan();
  const d = useDate();
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ['calls', 'customer', customerId],
    queryFn: () => api<CallNoteList>(`/calls?customerId=${customerId}&limit=${SHOWN}`),
  });
  const items = q.data?.items ?? [];
  const open = items.filter((n) => n.callback && !n.callbackDoneAt).length;
  return (
    <Card data-testid="customer-calls">
      {adding && <CallNoteDialog open onOpenChange={setAdding} link={{ customer: { id: customerId, name: customerName } }} phone={phone ?? null} />}
      <CardHeader
        icon={<PhoneCall />}
        title={t('cardTitle')}
        summary={q.data ? (open ? t('cardOpen', { count: open }) : items.length ? t('cardLast', { when: d.relative(items[0]!.createdAt) }) : t('cardEmpty')) : undefined}
        actions={
          can('call.manage') && (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('write')}
            </Button>
          )
        }
      />
      {q.data && !items.length ? (
        <p className="px-5 py-4 text-sm text-muted">{t('cardEmptyHint')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <CallNoteRow key={n.id} n={n} hideCustomer />
            ))}
          </ul>
          {q.data?.hasMore && (
            <div className="border-t border-line px-5 py-3">
              <Link href={`/calls?customerId=${customerId}`} className="tap-44 text-sm font-medium text-brand hover:underline">
                {t('cardAll')}
              </Link>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
