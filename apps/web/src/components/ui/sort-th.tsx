'use client';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Sıralanabilir tablo başlığı. `sort` "-" ile başlıyorsa azalan. Aynı başlığa ikinci basış yönü çevirir;
 * başka başlık önce `firstDesc` ise azalan (ör. miktar: en çok önce), değilse artan başlar.
 */
export function SortTh({
  k,
  sort,
  onSort,
  children,
  end,
  firstDesc,
  className,
}: {
  k: string;
  sort: string;
  onSort: (s: string) => void;
  children: ReactNode;
  end?: boolean;
  firstDesc?: boolean;
  className?: string;
}) {
  const active = sort.replace(/^-/, '') === k;
  const desc = sort.startsWith('-');
  const next = active ? (desc ? k : `-${k}`) : firstDesc ? `-${k}` : k;
  return (
    <th scope="col" aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'} className={cn('px-4 py-2.5 font-medium', end ? 'text-end' : 'text-start', className)}>
      <button type="button" onClick={() => onSort(next)} className={cn('inline-flex items-center gap-1 rounded hover:text-ink', active ? 'text-ink' : 'text-muted', end && 'flex-row-reverse')}>
        {children}
        {active ? desc ? <ArrowDown className="size-3.5" aria-hidden /> : <ArrowUp className="size-3.5" aria-hidden /> : <span className="size-3.5" />}
      </button>
    </th>
  );
}
