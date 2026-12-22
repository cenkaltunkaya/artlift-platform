'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, ChevronRight, Info, QrCode, Truck, Warehouse } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { use } from 'react';
import { toast } from 'sonner';
import { ArchiveButton } from '@/components/registry/archive-button';
import { BackLink } from '@/components/registry/back-link';
import { Qty, StockFlags } from '@/components/stock/badges';
import { MaterialForm, materialToForm } from '@/components/stock/material-form';
import { MovementList } from '@/components/stock/movement-list';
import { AccordionGroup, AccordionItem } from '@/components/ui/accordion';
import { LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/misc';
import { api, ApiError, patch } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import { useStockFormat, type Material, type MaterialDetail, type Movement } from '@/lib/stock';
import type { Page } from '@/lib/types';

export default function MaterialDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const locale = useLocale();
  const { id } = use(params);
  const t = useTranslations('stock.materials');
  const ts = useTranslations('stock');
  const tc = useTranslations('common');
  const can = useCan();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const f = useStockFormat();
  const key = ['material', id];
  const material = useQuery({ queryKey: key, queryFn: () => api<MaterialDetail>(`/materials/${id}`) });
  const movements = useQuery({
    queryKey: ['stock-movements', 'material', id],
    queryFn: () => api<Page<Movement>>(`/stock/movements?materialId=${id}&limit=10`),
  });

  if (material.isLoading) return <Skeleton className="h-64" />;
  if (material.error || !material.data) {
    return <EmptyState title={t('notFound')} action={<Link href="/stock/materials" className="text-brand hover:underline">{t('title')}</Link>} />;
  }
  const m = material.data;
  const archived = !!m.archivedAt;
  const withCost = can('stock.view_cost');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['materials'] });
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/stock/materials">{t('title')}</BackLink>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
              {m.name}
              <StockFlags belowCritical={m.belowCritical} negative={m.negative} />
              {archived && <Badge>{tc('archived')}</Badge>}
            </h1>
            <p className="mt-1 text-sm text-muted">{[m.code, m.category, m.brand, m.model, m.shelfLocation && t('shelfAt', { shelf: m.shelfLocation }), m.defaultSupplier].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('stock.move') && !archived && (
              <LinkButton href={`/stock/movements/new?material=${id}`} variant="secondary">
                <ArrowLeftRight className="size-4" aria-hidden />
                {t('newMovement')}
              </LinkButton>
            )}
            {can('stock.manage') && !archived && (
              <LinkButton href={`/stock/materials/labels?ids=${id}`} variant="secondary">
                <QrCode className="size-4" aria-hidden />
                {t('label')}
              </LinkButton>
            )}
            {can('stock.manage') && (
              <ArchiveButton
                path={`/materials/${id}`}
                archived={archived}
                title={t('archiveTitle')}
                text={t('archiveText')}
                doneArchive={t('archived')}
                doneRestore={t('restored')}
                onDone={refresh}
              />
            )}
          </div>
        </div>
      </div>
      {archived && <Alert tone="warning">{tc('archivedBanner')}</Alert>}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted">{t('total')}</p>
          <p className="mt-1 text-2xl font-semibold">
            <Qty value={m.totalQuantity} unit={m.unit} />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted">{t('criticalLevel')}</p>
          <p className="mt-1 text-2xl font-semibold">{m.criticalLevel === null ? '—' : <Qty value={m.criticalLevel} unit={m.unit} />}</p>
          {m.criticalLevel !== null && (
            <p className={m.belowCritical ? 'mt-1 text-xs font-medium text-warning' : 'mt-1 text-xs text-muted'}>{t('criticalBasis', { qty: f.qtyUnit(m.centralQuantity, m.unit) })}</p>
          )}
          {m.reorderQuantity !== null && <p className="text-xs text-muted">{t('reorderAt', { qty: f.qtyUnit(m.reorderQuantity, m.unit) })}</p>}
        </Card>
        {withCost && (
          <Card className="p-4">
            <p className="text-xs text-muted">{t('stockValue')}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{f.money(m.stockValue, m.currency)}</p>
            <p className="text-xs text-muted">{t('purchasePrice', { price: f.money(m.purchasePrice, m.currency) })}</p>
          </Card>
        )}
      </div>

      {/* Telefonda bölümler tek açık akordeon (Cenk 20.12: malzeme sayfası çok uzun); geniş ekranda hepsi açık. */}
      <AccordionGroup mobileOnly defaultOpen="balances">
      <div className="grid gap-6 lg:grid-cols-2">
        <AccordionItem id="balances">
        <Card>
          <CardHeader icon={<Warehouse />} title={t('balances')} summary={f.qtyUnit(m.totalQuantity, m.unit)} />
          {m.balances.length ? (
            <ul className="divide-y divide-line">
              {m.balances.map((b) => (
                <li key={b.depot.id}>
                  <Link href={`/stock/depots/${b.depot.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas/60">
                    {b.depot.type === 'VEHICLE' ? <Truck className="size-5 shrink-0 text-muted" aria-hidden /> : <Warehouse className="size-5 shrink-0 text-muted" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{b.depot.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {[ts(`depotType.${b.depot.type}`), b.depot.plate, b.depot.user && fullName(b.depot.user)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <Qty value={b.quantity} unit={m.unit} className="font-medium" />
                      {withCost && <span className="text-xs text-muted tabular-nums">{f.money(b.value, m.currency)}</span>}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t('noBalances')} description={can('stock.move') ? t('noBalancesHint') : undefined} />
          )}
        </Card>
        </AccordionItem>

        <AccordionItem id="movements">
        <Card>
          <CardHeader
            icon={<ArrowLeftRight />}
            title={t('recentMovements')}
            actions={
              <Link href={`/stock/movements?material=${id}`} className="text-sm text-brand hover:underline">
                {t('allMovements')}
              </Link>
            }
          />
          {movements.data?.items.length ? <MovementList items={movements.data.items} materialId={id} /> : <EmptyState title={t('noMovements')} />}
        </Card>
        </AccordionItem>
      </div>

      <AccordionItem id="info">
      <Card>
        <CardHeader icon={<Info />} title={t('info')} summary={[m.category, m.brand, m.model].filter(Boolean).join(' · ') || undefined} />
        <div className="p-5 sm:p-6">
          <MaterialForm
            key={m.version}
            disabled={archived || !can('stock.manage')}
            defaultValues={materialToForm(m, locale)}
            submitLabel={tc('save')}
            onSubmit={async (v) => {
              try {
                const next = await patch<Material>(`/materials/${id}`, { ...v, version: m.version });
                qc.setQueryData(key, { ...m, ...next });
                void qc.invalidateQueries({ queryKey: ['materials'] });
                void qc.invalidateQueries({ queryKey: ['material-categories'] });
                toast.success(tc('saved'));
              } catch (e) {
                if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
                  toast.error(errorText(e));
                  void material.refetch();
                  return;
                }
                throw e;
              }
            }}
          />
        </div>
      </Card>
      </AccordionItem>
      </AccordionGroup>
    </div>
  );
}
