'use client';
import { CONTACT_KINDS, type ContactKind } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, BookUser, Mail, MessageCircle, Pencil, Phone, Plus, Search } from 'lucide-react';
import { whatsappLink } from '@artlift/shared';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { useRecordMenu } from '@/components/ui/record-menu';
import { ContactActions } from '@/components/contacts/contact-actions';
import { ContactDialog } from '@/components/contacts/contact-dialog';
import { ListBar } from '@/components/ui/list-bar';
import { Button } from '@/components/ui/button';
import { ClearSearch } from '@/components/ui/clear-search';
import { Input } from '@/components/ui/field';
import { useDesktopScreen } from '@/components/ui/accordion';
import { ActionsTh, Badge, Card, EmptyState, InitialsTile, PageHeader, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { cn } from '@/lib/cn';
import type { Contact, ContactList } from '@/lib/contacts';
import { showPhone } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useSearchInUrl } from '@/lib/url-filters';

type Archived = 'false' | 'true';

/** Kişi rehberi (20.12.2026): bina yöneticileri, görevliler, cari yetkilileri, ofis. Ara / WhatsApp / E-posta tek dokunuşla. */
export default function ContactsPage() {
  const t = useTranslations('contacts');
  const tc = useTranslations('common');
  const can = useCan();
  const router = useRouter();
  const desktop = useDesktopScreen();
  const [archived, setArchived] = useState<Archived>('false');
  const [kind, setKind] = useState<ContactKind | ''>('');
  const [q, setQ] = useSearchInUrl();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { confirm, dialog } = useConfirm();
  const query = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ['contacts', archived, kind, query],
    queryFn: () => api<ContactList>(`/contacts?${new URLSearchParams({ archived, ...(kind ? { kind } : {}), ...(query ? { q: query } : {}) })}`),
  });
  const items = list.data?.items ?? [];
  const manage = can('contact.manage');
  // Hızlı oluştur "Kişi ekle" bu sayfayı ?new=1 ile açar.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (manage && p.get('new') === '1') {
      setAdding(true);
      p.delete('new');
      window.history.replaceState(null, '', `/contacts${p.size ? `?${p}` : ''}`);
    }
  }, [manage]);

  // Basılı tutma menüsü (Cenk 22.12): kişi kartındaki düğmelerle aynı işlemler ve aynı yetki.
  const menu = useRecordMenu<Contact>((c) => {
    const wa = c.phone ? whatsappLink(c.phone) : null;
    return {
      title: c.name,
      subtitle: [c.phone ? showPhone(c.phone) : null, where(c)].filter(Boolean).join(' · '),
      icon: <BookUser />,
      actions: [
        c.phone && { key: 'call', label: t('call'), icon: <Phone />, href: `tel:${c.phone.replace(/\s/g, '')}` },
        wa && { key: 'wa', label: t('whatsapp'), icon: <MessageCircle />, href: wa, newTab: true },
        c.email && { key: 'mail', label: t('mail'), icon: <Mail />, href: `mailto:${c.email}` },
        manage && !c.archivedAt && { key: 'edit', label: tc('edit'), icon: <Pencil />, onSelect: () => setEditing(c) },
        manage && {
          key: 'archive',
          label: c.archivedAt ? tc('restore') : tc('archive'),
          icon: c.archivedAt ? <ArchiveRestore /> : <Archive />,
          danger: !c.archivedAt,
          onSelect: () =>
            confirm({
              title: c.archivedAt ? t('restoreConfirm', { name: c.name }) : t('archiveConfirm', { name: c.name }),
              description: c.archivedAt ? undefined : t('archiveConfirmText'),
              confirmLabel: c.archivedAt ? tc('restore') : tc('archive'),
              danger: !c.archivedAt,
              run: async () => {
                try {
                  await post(`/contacts/${c.id}/${c.archivedAt ? 'restore' : 'archive'}`, {});
                  void qc.invalidateQueries({ queryKey: ['contacts'] });
                  void qc.invalidateQueries({ queryKey: ['contact'] });
                  toast.success(c.archivedAt ? t('restored') : t('archivedDone'));
                } catch (e) {
                  toast.error(errorText(e));
                }
              },
            }),
        },
      ],
    };
  });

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
      {menu.element}
      {dialog}
      {editing && <ContactDialog open onOpenChange={(o) => !o && setEditing(null)} contact={editing} />}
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
        <ListBar className="flex flex-col gap-3 border-b border-line p-3">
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
                  'h-8 shrink-0 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors',
                  kind === k ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line text-muted hover:text-ink',
                )}
              >
                {k ? t(`kind.${k}`) : t('allKinds')}
              </button>
            ))}
          </div>
        </ListBar>
        {list.isLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : list.error ? (
          <LoadError error={list.error} retrying={list.isFetching} onRetry={() => void list.refetch()} />
        ) : !items.length ? (
          <EmptyState
            icon={<BookUser />}
            title={query || kind ? t('emptySearch') : archived === 'true' ? t('emptyArchived') : t('empty')}
            description={!query && !kind && archived === 'false' ? t('emptyHint') : undefined}
            action={
              (query || kind) && (
                <ClearSearch
                  onClear={() => {
                    setQ('');
                    setKind('');
                  }}
                />
              )
            }
          />
        ) : desktop ? (
          // 24.12.2026 denetim (ekran-masaustu-saha-17): bilgisayarda (1280 px ve üstü) tablo; telefon ve tablette kart satırları.
          <table className="w-full text-sm" data-testid="contact-list">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                {(['name', 'role', 'phone', 'email'] as const).map((k) => (
                  <th key={k} scope="col" className="px-3 py-2.5 text-start font-medium first:ps-4">
                    {t(`col.${k}`)}
                  </th>
                ))}
                <ActionsTh />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((c) => (
                <tr key={c.id} {...menu.bind(c)} className="relative hover:bg-canvas/60">
                  <td className="px-3 py-2.5 ps-4">
                    <span className="flex items-center gap-3">
                      <InitialsTile name={c.name} />
                      <Link href={`/contacts/${c.id}`} className="font-medium after:absolute after:inset-0">
                        {c.name}
                      </Link>
                      {c.archivedAt && <Badge>{tc('archived')}</Badge>}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-muted">{where(c)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{c.phone ? <span className="ltr-nums">{showPhone(c.phone)}</span> : <span className="text-muted">—</span>}</td>
                  <td className="max-w-64 truncate px-3 py-2.5 text-muted">{c.email ?? '—'}</td>
                  <td className="py-1.5 pe-2">
                    <span className="relative z-10 flex items-center justify-end gap-2">
                      <ContactActions compact name={c.name} phone={c.phone} email={c.email} className="shrink-0 flex-nowrap" />
                      {menu.button(c)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="divide-y divide-line" data-testid="contact-list">
            {items.map((c) => (
              <li key={c.id} {...menu.bind(c)} className="flex items-center gap-3 px-4 py-3">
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
                        {showPhone(c.phone)}
                      </span>
                    )}
                  </span>
                </Link>
                <ContactActions compact mailOnWide={!!c.phone} name={c.name} phone={c.phone} email={c.email} className="shrink-0 flex-nowrap" />
                {menu.button(c, '-me-2')}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
