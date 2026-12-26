'use client';
import { InviteCard } from '@/components/portal/invite-card';
import { CustomerMessagesCard, EmailStatusAlert } from '@/components/messages/customer-cards';
import { BalanceSummaryCard } from '@/components/account/customer-cards';
import { useConfirm } from '@/components/confirm';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Building2, ChevronRight, FileSignature, MapPin, Plus, Building as BuildingIcon, PauseCircle, Pencil, PlayCircle, ReceiptText, ScrollText, Siren } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { use, useState } from 'react';
import { toast } from 'sonner';
import { ProspectBadge } from '@/components/quotes/badges';
import { QuotesCard } from '@/components/quotes/related-cards';
import { CustomerHistoryCard } from '@/components/registry/customer-history-card';
import { CustomerElevatorsCard } from '@/components/registry/customer-elevators-card';
import { ManagedBuildingsCard } from '@/components/registry/managed-buildings-card';
import { ArchiveButton, useArchive } from '@/components/registry/archive-button';
import { DuplicateHint } from '@/components/registry/duplicate-hint';
import { BackLink } from '@/components/registry/back-link';
import { CustomerForm, customerToForm } from '@/components/registry/customer-form';
import { ContactActions } from '@/components/contacts/contact-actions';
import { CustomerCallsCard } from '@/components/calls/customer-calls-card';
import { RecordTasksCard } from '@/components/tasks/record-tasks-card';
import { CustomerConversationsCard } from '@/components/conversations/customer-conversations-card';
import { EditRecordDialog, RecordInfoCard } from '@/components/registry/record-info';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { Button, DangerActions, LinkButton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { CustomerOpenFaultsCard } from '@/components/faults/history-card';
import { CustomerScorecardCard } from '@/components/reports/scorecard';
import { QuickTiles } from '@/components/ui/quick-tiles';
import { RecordHeader } from '@/components/ui/record-header';
import { useRecordMenu } from '@/components/ui/record-menu';
import { api, ApiError, patch, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { formatPhone } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useQuoteFormat } from '@/lib/quotes';
import type { Building, Customer, Page } from '@/lib/types';

export default function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('customers');
  const tct = useTranslations('contacts');
  const tb = useTranslations('buildings');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  // Kart bilgi gösterir, form ayrı pencerede (24.12.2026 denetim ekran-masaustu-saha-09; telefonda da 26.12.2026).
  const [editing, setEditing] = useState(false);
  const errorText = useErrorText();
  const [dups, setDups] = useState<{ id: string; name: string; code: string | null }[]>([]);
  const [converting, setConverting] = useState(false);
  const [convertSms, setConvertSms] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const ta = useTranslations('account');
  const { confirm, dialog: confirmDialog } = useConfirm();
  const money = useQuoteFormat().money;

  const key = ['customer', id];
  const customer = useQuery({ queryKey: key, queryFn: () => api<Customer>(`/customers/${id}`) });
  const buildings = useQuery({
    queryKey: ['buildings', 'of', id],
    queryFn: () => api<Page<Building>>(`/buildings?customerId=${id}&archived=all&limit=200`),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['customers'] });
    void qc.invalidateQueries({ queryKey: ['buildings'] });
    void qc.invalidateQueries({ queryKey: ['elevators'] });
  };
  const setActive = async (active: boolean) => {
    try {
      await post(`/customers/${id}/${active ? 'reactivate' : 'deactivate'}`);
      toast.success(active ? ta('customer.reactivated') : ta('customer.deactivated'));
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const askDeactivate = (balance?: string) =>
    confirm({
      title: ta('customer.deactivateTitle'),
      description: balance ? ta('customer.hasBalanceText', { balance: money(balance) }) : ta('customer.deactivateText'),
      confirmLabel: ta('customer.deactivate'),
      danger: true,
      run: () => setActive(false),
    });
  const archiveOptions = {
    path: `/customers/${id}`,
    title: t('archiveTitle'),
    text: t('archiveText', { buildings: customer.data?.buildingCount ?? 0, elevators: customer.data?.elevatorCount ?? 0 }),
    doneArchive: t('archived'),
    doneRestore: t('restored'),
    onDone: refresh,
    onError: (e: unknown) => {
      if (e instanceof ApiError && e.code === 'CUSTOMER_HAS_BALANCE') {
        askDeactivate(String((e.body.meta as { balance?: string } | undefined)?.balance ?? ''));
        return true;
      }
      return false;
    },
  };
  const archive = useArchive(archiveOptions);
  // Telefonda az kullanılan işlemler (Düzenle, Pasife al, Arşivle) başlıktaki "⋯" menüsünde (Cenk 26.12.2026).
  const menu = useRecordMenu<Customer>((r) => {
    const live = !r.archivedAt;
    const manage = can('customer.archive') && live;
    return {
      title: r.name,
      subtitle: r.code ?? undefined,
      icon: <BuildingIcon />,
      actions: [
        can('customer.update') && live && { key: 'edit', label: tc('edit'), icon: <Pencil />, onSelect: () => setEditing(true) },
        manage && r.status !== 'PROSPECT' && !r.deactivatedAt && { key: 'deactivate', label: ta('customer.deactivate'), icon: <PauseCircle />, danger: true, onSelect: () => askDeactivate() },
        manage && { key: 'archive', label: tc('archive'), icon: <Archive />, danger: true, onSelect: archive.askArchive },
      ],
    };
  });

  if (customer.isLoading) return <Skeleton className="h-64" />;
  if (customer.error || !customer.data) {
    return <EmptyState title={t('notFound')} action={<Link href="/customers" className="text-brand hover:underline">{t('title')}</Link>} />;
  }
  const c = customer.data;
  const archived = !!c.archivedAt;
  const prospect = c.status === 'PROSPECT';
  const showBalance = !prospect && !archived && can('account.read');
  const inactive = !!c.deactivatedAt;
  // Arşivli caride binalar da arşivlidir: o durumda arşivlenenler sayılır ki sayfa eski haliyle okunabilsin.
  const activeBuildings = (buildings.data?.items ?? []).filter((b) => archived || !b.archivedAt);
  // Aday cari (teklif aşaması) bina listesini görmeye devam eder: teklif binaya bağlanır, asansör henüz yoktur.
  // Yönetim şirketinin kendi binası olmaz; yönettiği binalar (bağlı cariler) listelenir.
  const cardMode = c.isManagementCompany ? 'managed' : !buildings.data ? null : !prospect && activeBuildings.length <= 1 ? 'elevators' : 'buildings';
  // Dönüştürmede SMS ayarı görünür ve değiştirilebilir (aday hızlı eklenirken kapalı kalmış olabilir).
  const convert = () => {
    setConvertSms(c.smsEnabled);
    setConverting(true);
  };
  const runConvert = async () => {
    setConvertBusy(true);
    try {
      const r = await post<Customer & { duplicates: { id: string; name: string; code: string | null }[] }>(`/customers/${id}/convert`, { smsEnabled: convertSms });
      setDups(r.duplicates);
      toast.success(t('converted'));
      setConverting(false);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setConvertBusy(false);
    }
  };

  const canEdit = can('customer.update') && !archived;
  const form = (
    <CustomerForm
      key={c.version}
      excludeId={c.id}
      linkedContact={c.contact ?? null}
      disabled={archived || !can('customer.update')}
      defaultValues={customerToForm(c)}
      submitLabel={tc('save')}
      onSubmit={async (v) => {
        try {
          const next = await patch<Customer>(`/customers/${id}`, { ...v, version: c.version });
          qc.setQueryData(key, { ...c, ...next });
          void qc.invalidateQueries({ queryKey: ['customers'] });
          setEditing(false);
          toast.success(tc('saved'));
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
            toast.error(errorText(e));
            void customer.refetch();
            return;
          }
          throw e;
        }
      }}
    />
  );

  return (
    <div className="flex flex-col gap-3 lg:gap-6">
      <RecordHeader
        back={<BackLink href="/customers">{t('title')}</BackLink>}
        icon={<BuildingIcon />}
        title={
          <>
            {c.name}
            <ProspectBadge status={c.status} />
            {archived && <Badge>{tc('archived')}</Badge>}
            {inactive && <Badge tone="warning">{ta('inactive')}</Badge>}
          </>
        }
        actions={
          <>
            <div className="flex flex-wrap gap-2 empty:hidden">
            {prospect && !archived && can('customer.update') && <Button onClick={convert}>{t('convert')}</Button>}
            {can('customer.archive') && !archived && !prospect && inactive && (
              <Button variant="secondary" onClick={() => void setActive(true)}>
                <PlayCircle className="size-4" aria-hidden />
                {ta('customer.reactivate')}
              </Button>
            )}
            {can('customer.archive') && archived && (
              <ArchiveButton {...archiveOptions} archived />
            )}
            {/* 24.12.2026 denetim (ekran-masaustu-saha-09): kart önce bilgi gösterir; "Düzenle" forma götürür. */}
            {can('customer.update') && !archived && (
                <Button variant="secondary" className="max-lg:hidden" data-testid="record-edit" onClick={() => setEditing(true)}>
                  <Pencil className="size-4" aria-hidden />
                  {tc('edit')}
                </Button>
              )}
            <DangerActions className="max-lg:hidden">
              {can('customer.archive') && !archived && !prospect && !inactive && (
                <Button variant="dangerOutline" onClick={() => askDeactivate()}>
                  <PauseCircle className="size-4" aria-hidden />
                  {ta('customer.deactivate')}
                </Button>
              )}
              {can('customer.archive') && !archived && (
                <ArchiveButton {...archiveOptions} archived={false} />
              )}
            </DangerActions>
            </div>
          </>
        }
        menu={menu.button(c, 'lg:hidden border border-line bg-surface')}
        // Kişi rehberi (20.12.2026): yetkili ve tek dokunuşla Ara / WhatsApp / E-posta
        below={c.contactName && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="customer-contact">
            <span className="min-w-0 text-sm">
              <span className="text-muted">{c.contactRole ? tct(`kind.${c.contactRole}`) : t('form.contactName')}: </span>
              {c.contactId && can('contact.read') ? (
                <Link href={`/contacts/${c.contactId}`} className="font-medium text-ink hover:text-brand hover:underline">
                  {c.contactName}
                </Link>
              ) : (
                <span className="font-medium">{c.contactName}</span>
              )}
            </span>
            <ContactActions compact name={c.contactName} phone={c.contact?.phone ?? c.phone} email={c.contact?.email ?? c.email} />
          </div>
        )}
      >
        <p className="mt-1 text-sm text-muted">
          {[c.code, c.isManagementCompany ? t('kind.MANAGEMENT.label') : t(`type.${c.type}`), !c.isManagementCompany && t('counts', { buildings: c.buildingCount, elevators: c.elevatorCount })].filter(Boolean).join(' · ')}
        </p>
        {c.parent && (
          <p className="mt-1 text-sm" data-testid="customer-parent">
            <span className="text-muted">{t('form.parent')}: </span>
            <Link href={`/customers/${c.parent.id}`} className="font-medium text-ink hover:text-brand hover:underline">
              {c.parent.name}
            </Link>
          </p>
        )}
      </RecordHeader>
      {menu.element}
      {archive.dialog}
      {!archived && (
        <QuickTiles
          className="lg:hidden"
          label={t('quick.label')}
          items={[
            showBalance && can('payment.collect') && can('payment.read') && { key: 'payment', label: ta('payments.new'), icon: <ReceiptText aria-hidden />, href: `/account/payments/new?customer=${id}`, primary: true },
            showBalance && { key: 'statement', label: ta('summary.statement'), icon: <ScrollText aria-hidden />, href: `/account/customers/${id}` },
            !prospect && !inactive && !c.isManagementCompany && can('fault.open') && { key: 'fault', label: t('quick.fault'), icon: <Siren aria-hidden />, href: `/faults/new?q=${encodeURIComponent(c.name)}` },
            !inactive && can('quote.create') && { key: 'quote', label: t('quick.quote'), icon: <FileSignature aria-hidden />, href: `/quotes/new?customer=${id}` },
          ]}
        />
      )}
      <Dialog
        open={converting}
        onOpenChange={(o) => !convertBusy && setConverting(o)}
        title={t('convertTitle')}
        description={t('convertText')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConverting(false)} disabled={convertBusy}>
              {tc('cancel')}
            </Button>
            <Button loading={convertBusy} onClick={runConvert}>
              {t('convert')}
            </Button>
          </>
        }
      >
        <Checkbox label={t('convertSms')} checked={convertSms} onChange={(e) => setConvertSms(e.target.checked)} />
      </Dialog>
      {confirmDialog}
      {/* guvenlik-04: teknisyen, henüz üstlenmediği (havuzdaki) arızanın carisinde iletişim/vergi bilgisini görmez. */}
      {c.limited && <Alert tone="brand">{t('limitedInfo')}</Alert>}
      {archived && <Alert tone="warning">{tc('archivedBanner')}</Alert>}
      {inactive && !archived && <Alert tone="warning">{ta('customer.inactiveBanner')}</Alert>}
      {!archived && <EmailStatusAlert customerId={id} />}
      {/* Telefonda bölümler tek açık akordeon (Cenk 19.12) ve hepsi kapalı gelir: özetler (bakiye, bina sayısı) başlıkta
          okunur, sayfa tek bakışta görünür (26.12.2026). Geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly>
      {showBalance && (
        <AccordionItem id="balance">
          <BalanceSummaryCard customerId={id} />
        </AccordionItem>
      )}
      {prospect && !archived && <Alert tone="warning">{t('prospectBanner')}</Alert>}
      <DuplicateHint title={t('convertDuplicates')} items={dups.map((d) => ({ id: d.id, href: `/customers/${d.id}`, label: d.code ? `${d.name} (${d.code})` : d.name }))} />

      {/* 26.12.2026 (Cenk): tek binalı ya da binasız caride bina katmanı gösterilmez; asansörler doğrudan burada.
          İkinci bina (blok) eklenince "Binalar" kartı görünür. Aday caride asansör olmaz, kart çizilmez. */}
      {cardMode === 'managed' && (
        <AccordionItem id="managed">
          <ManagedBuildingsCard customerId={id} archived={archived} />
        </AccordionItem>
      )}
      {cardMode === 'elevators' && (
        <AccordionItem id="elevators">
          <CustomerElevatorsCard customerId={id} building={activeBuildings[0] ?? null} archived={archived} onChanged={refresh} />
        </AccordionItem>
      )}
      {cardMode === 'buildings' && (
      <AccordionItem id="buildings">
      <Card>
        <CardHeader
          icon={<Building2 />}
          title={t('buildings')}
          summary={buildings.data ? t('buildingsSummary', { count: buildings.data.items.length }) : undefined}
          actions={
            can('building.create') &&
            !archived && (
              <LinkButton href={`/buildings/new?customer=${id}`} size="sm" variant="secondary">
                <Plus className="size-4" aria-hidden />
                {t('addBuilding')}
              </LinkButton>
            )
          }
        />
        {buildings.data?.items.length ? (
          <ul className="divide-y divide-line">
            {buildings.data.items.map((b) => (
              <li key={b.id}>
                <Link href={`/buildings/${b.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                  <Building2 className="size-5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {b.name}
                      {b.archivedAt && <Badge>{tc('archived')}</Badge>}
                    </span>
                    <span className="block truncate text-sm text-muted">{[b.region, b.address].filter(Boolean).join(' · ') || '—'}</span>
                  </span>
                  {b.latitude === null && <MapPin className="size-4 text-warning" aria-label={tb('noLocation')} />}
                  <span className="text-sm text-muted">{tb('elevatorCount', { count: b.elevatorCount ?? 0 })}</span>
                  <ChevronRight className="size-4 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t('buildingsEmpty')} />
        )}
      </Card>
      </AccordionItem>
      )}

      {/* 24.12.2026 (Cenk): onaylanan teklif carinin içine "aktif şantiye" olarak düşer; aynı kartta carinin tüm iş
          geçmişi (tamamlanan şantiyeler, tamirat, giderilmiş arızalar, parça değişimleri, yedek parça satışları) açılır-kapanır gruplarla.
          Gruplar sunucuda kendi okuma iznine bağlı; hiçbir grup izni yoksa kart hiç çizilmez. */}
      {!prospect && (can('workorder.read') || can('workorder.manage') || can('fault.read') || can('maintenance.read') || can('quote.read')) && (
        <AccordionItem id="history">
          <CustomerHistoryCard customerId={id} />
        </AccordionItem>
      )}

      {/* Görüşme notları (20.12.2026): arıza dışı aramalar ve geri dönülecekler */}
      {can('call.read') && (
        <AccordionItem id="calls">
          <CustomerCallsCard customerId={id} customerName={c.name} phone={c.contact?.phone ?? c.phone} />
        </AccordionItem>
      )}
      {/* Ar-Ge tur 11: carinin ve carinin kayıtlarının görevleri */}
      {can('task.read') && (
        <AccordionItem id="tasks">
          <RecordTasksCard refType="CUSTOMER" refId={id} label={c.name} />
        </AccordionItem>
      )}

      {/* Giderilmiş arızalar 24.12.2026'dan beri "İş geçmişi > Arızalar" grubunda; açık arızalar ayrı kartta kalır. */}
      {!prospect && can('fault.read') && (
        <AccordionItem id="openFaults">
          <CustomerOpenFaultsCard customerId={id} />
        </AccordionItem>
      )}

      {/* Ar-Ge tur 9: müşteriye performans karnesi (cari + rapor okuma; teknisyende yok) */}
      {!prospect && can('customer.read') && can('report.read') && (
        <AccordionItem id="scorecard">
          <CustomerScorecardCard customerId={id} customerName={c.name} />
        </AccordionItem>
      )}

      {/* 26.12.2026: telefonda da önce bilgi okunur; form "Bilgileri düzenle" ya da "⋯ > Düzenle" ile pencerede açılır. */}
      <AccordionItem id="info">
        <RecordInfoCard
          onEdit={canEdit ? () => setEditing(true) : undefined}
          items={[
            { label: t('form.type'), value: t(`type.${c.type}`) },
            { label: t('form.parent'), value: c.parent?.name },
            { label: t('form.kind'), value: c.isManagementCompany ? t('kind.MANAGEMENT.label') : null },
            { label: t('form.code'), value: c.code },
            { label: t('form.phone'), value: (c.contact?.phone ?? c.phone) && <span className="ltr-nums">{formatPhone((c.contact?.phone ?? c.phone)!)}</span> },
            { label: t('form.email'), value: c.contact?.email ?? c.email },
            { label: t('form.address'), value: [c.address, c.district, c.city].filter(Boolean).join(', '), wide: true },
            { label: c.type === 'INDIVIDUAL' ? t('form.taxNumberIndividual') : t('form.taxNumber'), value: c.taxNumber },
            { label: t('form.taxOffice'), value: c.taxOffice },
            { label: t('form.paymentTermDays'), value: c.paymentTermDays || null },
            { label: t('form.defaultWithholding'), value: c.defaultWithholdingTenths ? `${c.defaultWithholdingTenths}/10` : null },
            {
              label: t('form.preferences'),
              value: !c.limited && [c.smsEnabled && t('form.smsEnabled'), c.emailEnabled && t('form.emailEnabled'), c.eInvoice && t('form.eInvoice'), c.addVat && t('form.addVat')].filter(Boolean).join(' · '),
              wide: true,
            },
            { label: tc('notes'), value: c.notes, wide: true },
          ]}
        />
      </AccordionItem>
      {can('quote.read') && (
        <AccordionItem id="quotes">
          <QuotesCard customerId={id} newHref={`/quotes/new?customer=${id}`} />
        </AccordionItem>
      )}
      {/* 22.12.2026: müşterinin portal/uygulamadan yazdığı mesajlar */}
      {can('conversation.read') && (
        <AccordionItem id="conversations">
          <CustomerConversationsCard customerId={id} customerName={c.name} />
        </AccordionItem>
      )}
      <AccordionItem id="messages">
        <CustomerMessagesCard customerId={id} customerName={c.name} />
      </AccordionItem>
      {!prospect && (
        <AccordionItem id="invite">
          <InviteCard scopeType="CUSTOMER" scopeId={id} />
        </AccordionItem>
      )}
      </AccordionGroup>
      <EditRecordDialog open={editing} onClose={() => setEditing(false)} title={tc('recordInfoEdit')}>
        {form}
      </EditRecordDialog>
    </div>
  );
}
