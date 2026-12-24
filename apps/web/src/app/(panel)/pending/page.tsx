'use client';
import { CalendarDays, HandCoins, HardDrive, LifeBuoy, MapPin, Play, Undo2, Banknote, BadgeCheck, CloudOff, CloudUpload, Hammer, LogIn, LogOut, PackageSearch, PenLine, ReceiptText, RefreshCw, Trash2, WifiOff, Wrench, type LucideIcon } from 'lucide-react';
import { FaultIcon } from '@/components/icons';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useMoney } from '@/components/account/parts';
import { useConfirm } from '@/components/confirm';
import { usePendingReport } from '@/components/pending-ops';
import { Button } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from '@/components/ui/misc';
import { useDate } from '@/lib/format';
import { storageStatus } from '@/lib/offline-queue';
import { discardPending, flushAllPending, resendPending, useOnline, usePendingOps, type PendingFlush, type PendingKind, type PendingOp, type PendingStatus } from '@/lib/pending-ops';

const ICONS: Record<PendingKind, LucideIcon> = {
  maintenanceStart: Play,
  faultArrive: MapPin,
  faultCreate: FaultIcon,
  rescued: LifeBuoy,
  leaveSite: LogOut,
  partWithdraw: Undo2,
  firstLocation: MapPin,
  restock: PackageSearch,
  workOrderStep: Hammer,
  workOrderTask: Hammer,
  inspectionStart: BadgeCheck,
  leave: CalendarDays,
  advance: HandCoins,
  maintenance: Wrench,
  fault: FaultIcon,
  workOrder: Hammer,
  partRequest: PackageSearch,
  inspection: BadgeCheck,
  payment: Banknote,
  checkIn: LogIn,
  checkOut: LogOut,
  expense: ReceiptText,
  assetSign: PenLine,
};
const TONE: Record<PendingStatus, 'warning' | 'brand' | 'danger'> = { waiting: 'warning', sending: 'brand', failed: 'danger' };

/**
 * Bekleyen işlemler (24.12.2026, Cenk isteği): çekim yokken telefonda kalan bütün saha kayıtları tek listede.
 * İnternet gelince kendiliğinden gönderilir; gönderilemeyen kayıt sebebiyle burada kalır ("Yeniden gönder" / "Kaldır").
 */
export default function PendingOpsPage() {
  const t = useTranslations('pendingOps');
  const tAll = useTranslations();
  const d = useDate();
  const money = useMoney();
  const ops = usePendingOps();
  const online = useOnline();
  const report = usePendingReport();
  const { confirm, dialog } = useConfirm();
  const [busyAll, setBusyAll] = useState(false);
  // Telefonda kalan yer: fotoğraflı kayıtlar sığacak mı (tarayıcı bildirirse).
  const [storage, setStorage] = useState<'ok' | 'low' | 'unknown'>('unknown');
  useEffect(() => {
    let alive = true;
    void storageStatus().then((r) => alive && setStorage(r.state));
    return () => {
      alive = false;
    };
  }, [ops.length]);

  const name = (o: PendingOp) => t(`kind.${o.kind}`, { label: o.label, amount: o.amount ? money(o.amount) : '' });
  const errorText = (o: PendingOp) => {
    const e = o.lastError;
    if (!e) return null;
    // Formun başlatma kaydı henüz gitmedi: sıra bekliyor (hata değil).
    if (e.code === 'WAITS_START') return t('waitsStart');
    if (o.status !== 'failed') return t('transient');
    // Sebep her zaman okunur metinle yazılır; çevirisi olmayan (ya da eksik bilgili) hata kodu ekrana çıkmaz.
    let text = t('unknownReason');
    try {
      if (tAll.has(e.messageKey)) text = tAll(e.messageKey, (e.meta ?? {}) as Record<string, string | number>);
    } catch {
      text = t('unknownReason');
    }
    return t('reason', { text: /^[a-z]+(\.[A-Za-z0-9_]+)+$/.test(text) ? t('unknownReason') : text });
  };
  /** Sonuç bildirimi; hiçbir şey gitmediyse nedenini de söyler (düğmeye basan kişi sessizlikle kalmasın). */
  const after = (r: PendingFlush) => {
    report(r);
    if (r.offline) toast.error(t('stillOffline'));
    else if (!r.sent && !r.rejected && r.retrying) toast.error(t('nothingSent'));
  };
  const sendAll = async () => {
    setBusyAll(true);
    try {
      after(await flushAllPending({ includeRejected: true }));
    } finally {
      setBusyAll(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <PageHeader
        icon={<CloudUpload />}
        title={t('title')}
        description={t('description')}
      />
      {!online && (
        <Alert tone="warning">
          <span className="flex items-center gap-2">
            <WifiOff className="size-4 shrink-0" aria-hidden />
            {t('offline')}
          </span>
        </Alert>
      )}
      {ops.length > 0 && (
        <Button className="h-12 w-full text-base sm:h-11 sm:w-auto sm:self-end sm:text-sm" onClick={() => void sendAll()} loading={busyAll} disabled={!online} title={online ? undefined : t('offlineHint')}>
          {!busyAll && <RefreshCw className="size-4.5" aria-hidden />}
          {t('sendAll')}
        </Button>
      )}
      <Card>
        <CardHeader title={t('listTitle', { count: ops.length })} />
        {!ops.length ? (
          <EmptyState icon={<CloudOff />} title={t('empty')} description={t('emptyText')} />
        ) : (
          <ul className="divide-y divide-line" data-testid="pending-list">
            {ops.map((o) => {
              const Icon = ICONS[o.kind];
              const err = errorText(o);
              const meta = [o.detail ? t(`detail.${o.detail}`) : '', d.dateTime(o.createdAt), o.files ? t('files', { count: o.files }) : '', o.attempts ? t('attempts', { count: o.attempts }) : ''].filter(Boolean);
              return (
                <li key={o.key} data-status={o.status} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${o.status === 'failed' ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand'}`}>
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{name(o)}</p>
                      <p className="text-[0.8125rem] text-muted">{meta.join(' · ')}</p>
                      <p className="mt-1.5">
                        <Badge tone={TONE[o.status]}>{t(`status.${o.status}`)}</Badge>
                      </p>
                      {err && <p className={`mt-1.5 text-[0.8125rem] ${o.status === 'failed' ? 'text-danger' : 'text-muted'}`}>{err}</p>}
                      {o.status === 'failed' && <p className="mt-1 text-[0.8125rem] text-muted">{t('failedHelp')}</p>}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2 sm:flex-col lg:flex-row">
                    <Button
                      variant={o.status === 'failed' ? 'primary' : 'secondary'}
                      size="touch" className="flex-1 sm:flex-none"
                      loading={o.status === 'sending'}
                      disabled={!online || busyAll}
                      title={online ? undefined : t('offlineHint')}
                      onClick={() => void resendPending(o).then(after)}
                    >
                      {o.status !== 'sending' && <RefreshCw className="size-4" aria-hidden />}
                      {t('resend')}
                    </Button>
                    {(o.status === 'failed' || !!o.lastError) && (
                      <Button
                        variant="dangerOutline"
                        size="touch" className="flex-1 sm:flex-none"
                        onClick={() =>
                          confirm({
                            title: t('removeTitle'),
                            description: t('removeText', { name: name(o) }),
                            confirmLabel: t('remove'),
                            danger: true,
                            run: async () => {
                              discardPending(o);
                              toast.success(t('removed'));
                            },
                          })
                        }
                      >
                        <Trash2 className="size-4" aria-hidden />
                        {t('remove')}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {storage !== 'unknown' && (
        <p data-testid="storage-status" data-state={storage} className={`flex items-center gap-2 px-1 text-[0.8125rem] ${storage === 'low' ? 'font-medium text-danger' : 'text-muted'}`}>
          <HardDrive className="size-4 shrink-0" aria-hidden />
          {t(storage === 'low' ? 'storageLow' : 'storageOk')}
        </p>
      )}
    </div>
  );
}
