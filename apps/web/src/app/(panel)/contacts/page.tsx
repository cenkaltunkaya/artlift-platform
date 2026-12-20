'use client';
import { CONTACT_KINDS, type ContactKind } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { BookUser, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { ContactActions } from '@/components/contacts/contact-actions';
import { ContactDialog } from '@/components/contacts/contact-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { Badge, Card, EmptyState, InitialsTile, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { Contact, ContactList } from '@/lib/contacts';
import { displayPhone } from '@/lib/format';
import { useCan } from '@/lib/session';

type Archived = 'false' | 'true';

/** Kişi rehberi (20.12.2026): bina yöneticileri, görevliler, cari yetkilileri, ofis. Ara / WhatsApp / E-posta tek dokunuşla. */
export default function ContactsPage() {
  const t = useTranslations('contacts');
  const tc = useTranslations('common');
  const can = useCan();
  const router = useRouter();
  const [archived, setArchived] = useState<Archived>('false');
  const [kind, setKind] = useState<ContactKind | ''>('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['contacts', archived, kind, query],
    queryFn: () => api<ContactList>(`/contacts?${new URLSearchParams({ archived, ...(kind ? { kind } : {}), ...(query ? { q: query } : {}) })}`),
  });
  const items = list.data?.items ?? [];
  const manage = can('contact.manage');
  // Hızlı oluştur "Kişi ekle" bu sayfayı ?new=1 ile açar.
  useEffect(() => {
    if (manage && new URLSearchParams(window.location.search).get('new') === '1') {
      setAdding(true);
      window.history.replaceState(null, '', '/contacts');
    }
  }, [manage]);

  const where = (c: Contact) => {
    const first = c.links[0];
    // Sıfat önce: telefonda uzun cari adı kesilse de sıfat görünsün.
    const parts = first ? [`${t(`kind.${first.role}`)} · ${first.name}`] : [t(`kind.${c.kind}`)];
    if (c.links.length > 1) parts.push(t('moreLinks', { count: c.links.length - 1 }));
    else if (!first && c.organization) parts.push(c.organization);
    return parts.join(' · ');
  };

  return (
    <div>
      {adding && <ContactDialog open onOpenChange={setAdding} initialKind={kind || undefined} onSaved={(c) => router.push(`/contacts/${c.id}`)} />}
      <PageHeader
        icon={<BookUser />}
        title={t('title')}
        description={t('description')}
        actions={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('new')}
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3">
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label={t('viewLabel')} className="inline-flex rounded-lg border border-line p-0.5">
              {(['false', 'true'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={archived === v}
                  onClick={() => setArchived(v)}
                  className={cn('h-9 rounded-md px-3 text-sm font-medium', archived === v ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:text-ink')}
                >
                  {t(`view.${v === 'false' ? 'active' : 'archived'}`)}
                </button>
              ))}
            </div>
            <label className="relative min-w-48 flex-1">
              <span className="sr-only">{t('search')}</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} className="ps-9" />
            </label>
          </div>
          {/* Türe göre süzgeç: telefonda yatay kayar */}
          <div role="group" aria-label={t('kindsLabel')} className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5">
            {(['', ...CONTACT_KINDS] as const).map((k) => (
              <button
                key={k || 'all'}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  'h-8 shrink-0 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
                  kind === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {k ? t(`kind.${k}`) : t('allKinds')}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : list.error ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => void list.refetch()} />
        ) : !items.length ? (
          <EmptyState icon={<BookUser />} title={query || kind ? t('emptySearch') : archived === 'true' ? t('emptyArchived') : t('empty')} description={!query && !kind && archived === 'false' ? t('emptyHint') : undefined} />
        ) : (
          <ul className="divide-y divide-line" data-testid="contact-list">
            {items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <Link href={`/contacts/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:text-brand">
                  <InitialsTile name={c.name} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{c.name}</span>
                      {c.archivedAt && <Badge>{tc('archived')}</Badge>}
                    </span>
                    <span className="block truncate text-sm text-muted">{where(c)}</span>
                    {c.phone && (
                      <span className="block truncate text-xs text-muted" dir="ltr">
                        {displayPhone(c.phone)}
                      </span>
                    )}
                  </span>
                </Link>
                <ContactActions compact name={c.name} phone={c.phone} email={c.email} className="shrink-0 flex-nowrap" />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
