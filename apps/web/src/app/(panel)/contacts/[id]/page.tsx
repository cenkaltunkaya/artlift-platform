'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Building, Building2, ChevronRight, Mail, Pencil, Phone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ContactActions } from '@/components/contacts/contact-actions';
import { ContactDialog } from '@/components/contacts/contact-dialog';
import { ContactPortalCard } from '@/components/contacts/contact-portal';
import { BackLink } from '@/components/registry/back-link';
import { Button, DangerActions } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, InitialsTile, Skeleton } from '@/components/ui/misc';
import { LoadError } from '@/components/ui/load-error';
import { api, post } from '@/lib/api';
import type { Contact } from '@/lib/contacts';
import { useErrorText } from '@/lib/errors';
import { displayPhone } from '@/lib/format';
import { useCan } from '@/lib/session';

/** Kişi kartı (20.12.2026): iletişim düğmeleri ve kişinin yetkilisi/yöneticisi olduğu cariler ve binalar. */
export default function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('contacts');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['contact', id], queryFn: () => api<Contact>(`/contacts/${id}`) });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error && !q.data) return <LoadError detail error={q.error} retrying={q.isFetching} onRetry={() => void q.refetch()} />;
  if (!q.data) return <EmptyState title={t('notFound')} action={<Link href="/contacts" className="text-brand hover:underline">{t('back')}</Link>} />;
  const c = q.data;
  const manage = can('contact.manage');

  const toggleArchive = async () => {
    setBusy(true);
    try {
      await post(`/contacts/${c.id}/${c.archivedAt ? 'restore' : 'archive'}`, {});
      void qc.invalidateQueries({ queryKey: ['contact'] });
      void qc.invalidateQueries({ queryKey: ['contacts'] });
      toast.success(c.archivedAt ? t('restored') : t('archivedDone'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const info: [string, ReactNode][] = [
    [
      t('field.phone'),
      c.phone ? (
        <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 text-brand hover:underline" dir="ltr">
          <Phone className="size-3.5" aria-hidden />
          {displayPhone(c.phone)}
        </a>
      ) : (
        '—'
      ),
    ],
    [
      t('field.email'),
      c.email ? (
        <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 break-all text-brand hover:underline" dir="ltr">
          <Mail className="size-3.5 shrink-0" aria-hidden />
          {c.email}
        </a>
      ) : (
        '—'
      ),
    ],
    [t('field.kind'), t(`kind.${c.kind}`)],
  ];
  if (c.organization) info.push([t('field.organization'), c.organization]);
  if (c.note) info.push([t('field.note'), <span key="n" className="whitespace-pre-line">{c.note}</span>]);

  return (
    <div className="flex flex-col gap-6">
      {editing && <ContactDialog open onOpenChange={setEditing} contact={c} />}
      <div>
        <BackLink href="/contacts">{t('back')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <InitialsTile name={c.name} className="size-12 rounded-xl text-base" />
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
                {c.name}
                {c.archivedAt && <Badge>{tc('archived')}</Badge>}
              </h1>
              <p className="mt-0.5 text-sm text-muted">{[t(`kind.${c.kind}`), c.organization].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {manage && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden />
                {tc('edit')}
              </Button>
            )}
            <DangerActions>
              {manage && (
                <Button variant="secondary" loading={busy} onClick={toggleArchive}>
                  {c.archivedAt ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
                  {c.archivedAt ? tc('restore') : tc('archive')}
                </Button>
              )}
            </DangerActions>
          </div>
        </div>
        <ContactActions name={c.name} phone={c.phone} email={c.email} className="mt-4 [&>a]:flex-1 sm:[&>a]:flex-none" />
      </div>

      <Card>
        <dl className="grid gap-x-6 gap-y-3 p-5 sm:grid-cols-2">
          {info.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="mt-0.5 text-sm">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <CardHeader title={t('links')} description={c.links.length ? undefined : t('linksHint')} />
        {c.links.length ? (
          <ul className="divide-y divide-line" data-testid="contact-links">
            {c.links.map((l) => (
              <li key={`${l.type}-${l.id}`}>
                <Link href={l.type === 'customer' ? `/customers/${l.id}` : `/buildings/${l.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                  {l.type === 'customer' ? <Building className="size-5 shrink-0 text-muted" aria-hidden /> : <Building2 className="size-5 shrink-0 text-muted" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{l.name}</span>
                    <span className="block truncate text-sm text-muted">
                      {[t(`kind.${l.role}`), l.type === 'customer' ? t('linkCustomer') : t('linkBuilding'), l.customerName].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted">{t('linksEmpty')}</p>
        )}
      </Card>

      {can('portal.manage') && <ContactPortalCard contact={c} />}
    </div>
  );
}
