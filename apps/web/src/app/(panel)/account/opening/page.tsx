'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FileSpreadsheet, ScrollText, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { OpeningSteps, suggestKey } from '@/components/account/opening';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { OPENING_MATCHED, type OpeningImport, type OpeningImportListItem } from '@/lib/account';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';

/** Açılış Fişi yükleme sihirbazı, 1. adım: BAYT'tan alınan bakiye dosyasını seç (xlsx / csv). */
export default function OpeningPage() {
  const t = useTranslations('account.opening');
  const router = useRouter();
  const d = useDate();
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const list = useQuery({ queryKey: ['account', 'opening-imports'], queryFn: () => api<OpeningImportListItem[]>('/account/opening-imports') });

  const upload = async (f: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api<OpeningImport>('/account/opening-imports', { method: 'POST', form: fd });
      if (r.suggestedMapping) sessionStorage.setItem(suggestKey(r.id), JSON.stringify(r.suggestedMapping));
      router.push(`/account/opening/${r.id}`);
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<ScrollText />} title={t('title')} description={t('description')} />
      <OpeningSteps current={0} />
      <Card>
        <CardHeader icon={<Upload />} title={t('fileTitle')} description={t('fileText')} />
        <div className="p-5">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void upload(f);
            }}
            className={`flex min-h-40 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${drag ? 'border-brand bg-brand-soft' : 'border-line hover:border-brand/60'}`}
          >
            <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-lg shadow-brand/30">
              <FileSpreadsheet className="size-7" />
            </span>
            <span className="font-medium">{t('pick')}</span>
            <span className="text-sm text-muted">{t('pickHint')}</span>
            <input ref={input} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" aria-label={t('pick')} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            {busy && (
              <Button variant="ghost" loading>
                {t('uploading')}
              </Button>
            )}
          </label>
          <ul className="mt-4 list-disc space-y-1 ps-5 text-[0.8125rem] text-muted">
            <li>{t('rule1')}</li>
            <li>{t('rule2')}</li>
            <li>{t('rule3')}</li>
          </ul>
        </div>
      </Card>

      <Card>
        <CardHeader title={t('history')} />
        {list.isLoading ? (
          <Skeleton className="m-4 h-20" />
        ) : !list.data?.length ? (
          <EmptyState title={t('noHistory')} />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((i) => {
              const matched = OPENING_MATCHED.reduce((n, s) => n + (i.counts[s] ?? 0), 0);
              return (
                <li key={i.id}>
                  <Link href={`/account/opening/${i.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-medium">{i.number}</span>
                        <Badge tone={i.status === 'COMMITTED' ? 'success' : 'warning'}>{t(`status.${i.status}`)}</Badge>
                        {(i.counts.UNMATCHED ?? 0) > 0 && <Badge tone="danger">{t('unmatchedCount', { count: i.counts.UNMATCHED ?? 0 })}</Badge>}
                      </span>
                      <span className="block truncate text-[0.8125rem] text-muted">
                        {i.fileName} · {t('rowsLine', { rows: i.rowCount, written: i.counts.WRITTEN ?? 0, matched })} · {d.dateTime(i.createdAt)}
                      </span>
                    </span>
                    <ChevronRight className="size-4 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
