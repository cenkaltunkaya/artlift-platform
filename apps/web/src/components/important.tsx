'use client';
import { canBeImportant, IMPORTANT_KIND_PERMISSION, type ImportantKind } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Star, StarOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { RecordAction } from '@/components/ui/record-menu';
import { api, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import { useCan, useIsCustomer } from '@/lib/session';

/** Yıldızlı kayıt (26.12.2026 Cenk): firma geneli "Önemli" işareti; ana sayfanın en üstünde listelenir. */
export type ImportantItem = { id: string; kind: ImportantKind; createdAt: string; recordId: string; number: string; title: string; detail: string; status: string };

const KEY = ['important'];
export const IMPORTANT_HREF: Record<ImportantKind, string> = { fault: '/faults', quote: '/quotes', part_request: '/part-requests', work_order: '/work-orders', contract: '/contracts' };

export function useImportant() {
  const can = useCan();
  const isCustomer = useIsCustomer();
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<ImportantItem[]>('/important'),
    enabled: !isCustomer && Object.values(IMPORTANT_KIND_PERMISSION).some((p) => can(p)),
    staleTime: 60_000,
  });
}

/** Yıldızı koyar/kaldırır; satır menüsünde `action`, kayıt sayfasında `StarButton` kullanır. */
export function useStar() {
  const t = useTranslations('important');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const marks = useImportant().data;
  const find = (kind: ImportantKind, recordId: string) => marks?.find((m) => m.kind === kind && m.recordId === recordId);
  const toggle = async (kind: ImportantKind, recordId: string) => {
    const m = find(kind, recordId);
    try {
      qc.setQueryData(KEY, await post<ImportantItem[]>(m ? `/important/${m.id}/remove` : '/important', m ? {} : { kind, recordId }));
      toast.success(t(m ? 'removed' : 'added'));
    } catch (e) {
      toast.error(errorText(e));
      void qc.invalidateQueries({ queryKey: KEY });
    }
  };
  const allowed = (kind: ImportantKind, status: string) => !!marks && can(IMPORTANT_KIND_PERMISSION[kind]) && canBeImportant(kind, status);
  const action = (kind: ImportantKind, recordId: string, status: string): RecordAction | false => {
    if (!allowed(kind, status)) return false;
    const on = !!find(kind, recordId);
    return { key: 'star', label: t(on ? 'remove' : 'add'), icon: on ? <StarOff /> : <Star />, onSelect: () => void toggle(kind, recordId) };
  };
  return { find, toggle, allowed, action };
}

/** Kayıt sayfasında başlığın yanındaki yıldız. Kapanmış kayıtta görünmez. */
export function StarButton({ kind, id, status }: { kind: ImportantKind; id: string; status: string }) {
  const t = useTranslations('important');
  const star = useStar();
  if (!star.allowed(kind, status)) return null;
  const on = !!star.find(kind, id);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={t('star')}
      title={t(on ? 'remove' : 'add')}
      onClick={() => void star.toggle(kind, id)}
      className="flex size-10 shrink-0 items-center justify-center rounded-lg tap-44 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand"
    >
      <Star className={cn('size-5.5', on ? 'fill-label-yellow text-label-yellow' : 'text-muted')} aria-hidden />
    </button>
  );
}
