'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BackupItem, BackupOverview, BackupRestoreState } from '@artlift/shared';
import { CircleCheck, DatabaseBackup, HardDrive, History, RotateCcw, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input } from '@/components/ui/field';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { api, ApiError, post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import { useDate } from '@/lib/format';
import { useMe } from '@/lib/session';

/**
 * Aşama 15 (gereksinimler "Aşama 15 kararları" B.2, mimari 15.3): yedekler tarih tarih listelenir, her doğrulanmış yedeğin yanında "Geri yükle" (sahip kararı 18.12). Yalnız firma
 * sahibi ve `system.backup` izni verilen kişi görür (sunucu ayrıca denetler). Geri dönüşü sunucudaki ayrı görev yapar;
 * bu ekran isteği bırakır ve ilerlemeyi gösterir. Bakım sayfası açılınca tarayıcı o sayfaya geçer.
 */
const key = ['system', 'backups'] as const;
const active = (r: BackupRestoreState | null | undefined) => r?.status === 'BEKLIYOR' || r?.status === 'CALISIYOR';

function useSize() {
  return (bytes: number) => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} GB`;
    return `${Math.max(1, Math.round(bytes / 1024 ** 2)).toLocaleString('tr-TR')} MB`;
  };
}

export default function BackupsPage() {
  const t = useTranslations('backups');
  const d = useDate();
  const size = useSize();
  const qc = useQueryClient();
  const fails = useRef(0);
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<BackupOverview>('/system/backups'),
    refetchInterval: (query) => (active(query.state.data?.restore) ? 3000 : 60_000),
  });
  const [target, setTarget] = useState<BackupItem | null>(null);
  const o = q.data;
  const running = active(o?.restore);

  // Geri dönüş sürerken sunucu bakım sayfasına geçer (API yanıt vermez): sayfa yenilenince bakım ekranı ilerlemeyi gösterir.
  useEffect(() => {
    if (!running) {
      fails.current = 0;
      return;
    }
    if (q.isError) {
      fails.current += 1;
      if (fails.current >= 2) window.location.reload();
    } else fails.current = 0;
  }, [running, q.isError, q.errorUpdatedAt]);

  const canRestore = !!o?.restoreEnabled && !running;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader icon={<DatabaseBackup />} title={t('title')} description={t('description')} />

      {q.isLoading ? (
        <Skeleton className="h-48" />
      ) : !o ? (
        <Alert>{t('loadError')}</Alert>
      ) : !o.installed ? (
        <Card>
          <EmptyState icon={<DatabaseBackup className="size-8" />} title={t('notInstalled.title')} description={t('notInstalled.text')} />
        </Card>
      ) : (
        <>
          {o.restore && <RestoreProgress r={o.restore} />}

          <Card>
            <CardHeader icon={<History />} title={t('status.title')} />
            <div className="grid gap-3 p-5 text-sm sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <span className="text-muted">{t('status.lastSuccess')}</span>
                <span className="font-medium">
                  {o.lastSuccessAt ? (
                    <>
                      {d.dateTime(o.lastSuccessAt)} <span className="text-muted">({d.relative(o.lastSuccessAt)})</span>
                    </>
                  ) : (
                    t('status.never')
                  )}
                </span>
              </div>
              <div className="flex flex-col items-start gap-1">
                <span className="text-muted">{t('status.health')}</span>
                {o.stale ? <Badge tone="danger">{t('status.stale')}</Badge> : <Badge tone="success">{t('status.ok')}</Badge>}
              </div>
              {o.diskPercent !== null && (
                <div className="flex flex-col items-start gap-1">
                  <span className="flex items-center gap-1.5 text-muted">
                    <HardDrive className="size-4" aria-hidden />
                    {t('status.disk')}
                  </span>
                  <Badge tone={o.diskPercent >= 80 ? 'danger' : o.diskPercent >= 65 ? 'warning' : 'neutral'}>%{o.diskPercent}</Badge>
                </div>
              )}
              {/* guvenlik-11: aylık geri yükleme denemesinin sonucu */}
              {o.restoreTest && (
                <div className="flex flex-col items-start gap-1 sm:col-span-3" data-testid="restore-test">
                  <span className="text-muted">{t('status.restoreTest')}</span>
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {d.dateTime(o.restoreTest.at)}
                    {o.restoreTest.ok ? <Badge tone="success">{t('status.restoreTestOk')}</Badge> : <Badge tone="danger">{t('status.restoreTestFailed')}</Badge>}
                  </span>
                  {!o.restoreTest.ok && <Alert>{t('status.restoreTestFailedText')}</Alert>}
                </div>
              )}
              {/* mimari-01: yedeğin sunucu dışındaki ikinci kopyası */}
              {o.offsite && (
                <div className="flex flex-col items-start gap-1 sm:col-span-3" data-testid="offsite-copy">
                  <span className="text-muted">{t('status.offsite')}</span>
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {!o.offsite.configured ? (
                      <Badge tone="warning">{t('status.offsiteNone')}</Badge>
                    ) : o.offsite.stale ? (
                      <Badge tone="danger">{t('status.offsiteFailed')}</Badge>
                    ) : (
                      <Badge tone="success">{t('status.offsiteOn')}</Badge>
                    )}
                    {o.offsite.configured && (
                      <span className="text-muted">
                        {o.offsite.lastCopyAt ? t('status.offsiteLast', { when: d.dateTime(o.offsite.lastCopyAt) }) : t('status.offsiteNever')}
                      </span>
                    )}
                  </span>
                  {!o.offsite.configured && <Alert>{t('status.offsiteNoneText')}</Alert>}
                  {o.offsite.configured && o.offsite.stale && <Alert>{t('status.offsiteFailedText')}</Alert>}
                </div>
              )}
              <p className="text-[0.8125rem] text-muted sm:col-span-3">{t('status.schedule')}</p>
              {o.stale && (
                <div className="sm:col-span-3">
                  <Alert>{t('status.staleText')}</Alert>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader icon={<RotateCcw />} title={t('list.title')} description={t('list.text')} />
            {!o.restoreEnabled && (
              <div className="px-5 pt-4">
                <Alert tone="warning">{t('list.disabled')}</Alert>
              </div>
            )}
            {!o.backups.length ? (
              <EmptyState icon={<DatabaseBackup className="size-8" />} title={t('list.empty')} />
            ) : (
              <ul className="divide-y divide-line" aria-label={t('list.title')}>
                {o.backups.map((b) => (
                  <li key={b.id} className="flex items-center gap-3 px-5 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold">{d.longDate(b.createdAt)}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted">
                        <span className="ltr-nums">{d.time(b.createdAt)}</span>
                        <span aria-hidden>·</span>
                        <span>{t(`kind.${b.kind}`)}</span>
                        <span aria-hidden>·</span>
                        <span className="ltr-nums">{size(b.size)}</span>
                        {b.verified ? (
                          <Badge tone="success">
                            <CircleCheck className="size-3.5" aria-hidden />
                            {t('list.verified')}
                          </Badge>
                        ) : (
                          <Badge tone="warning">{t('list.unverified')}</Badge>
                        )}
                      </p>
                    </div>
                    <Button variant="danger" className="shrink-0" disabled={!b.verified || !canRestore} onClick={() => setTarget(b)}>
                      <RotateCcw className="size-4" aria-hidden />
                      {t('list.restore')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {target && (
        <ConfirmRestore
          backup={target}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            void qc.invalidateQueries({ queryKey: key });
          }}
        />
      )}
    </div>
  );
}

function RestoreProgress({ r }: { r: BackupRestoreState }) {
  const t = useTranslations('backups.progress');
  const steps = useTranslations('maintenancePage.steps');
  const d = useDate();
  const tone = r.status === 'BASARILI' ? 'success' : r.status === 'BASARISIZ' ? 'danger' : 'brand';
  return (
    <Card className={r.status === 'BASARISIZ' ? 'border-danger/40' : r.status === 'BASARILI' ? 'border-success/40' : 'border-brand/40'}>
      <CardHeader
        icon={r.status === 'BASARISIZ' ? <TriangleAlert /> : r.status === 'BASARILI' ? <CircleCheck /> : <RotateCcw />}
        title={t(`status.${r.status}`)}
        description={r.finishedAt ? d.dateTime(r.finishedAt) : r.startedAt ? d.dateTime(r.startedAt) : undefined}
      />
      <div className="flex flex-col gap-3 p-5" role="status" aria-live="polite">
        <div className="h-2.5 overflow-hidden rounded-full bg-line" aria-hidden>
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${tone === 'danger' ? 'bg-danger' : tone === 'success' ? 'bg-success' : 'bg-brand'}`}
            style={{ width: `${Math.max(5, r.percent)}%` }}
          />
        </div>
        <p className="text-sm font-medium">{steps.has(r.step) ? steps(r.step) : r.step}</p>
        {r.status === 'BASARISIZ' && r.error && <Alert>{t.has(`error.${r.error}`) ? t(`error.${r.error}`) : t('error.other')}</Alert>}
        {(r.status === 'BEKLIYOR' || r.status === 'CALISIYOR') && <p className="text-[0.8125rem] text-muted">{t('runningNote')}</p>}
      </div>
    </Card>
  );
}

function ConfirmRestore({ backup, onClose, onDone }: { backup: BackupItem; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('backups.confirm');
  const tc = useTranslations('common');
  const d = useDate();
  const me = useMe();
  const errorText = useErrorText();
  const totpEnabled = me.user.totpEnabled;
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState<{ password?: string; totp?: string }>({});
  const [error, setError] = useState<string | null>(null);

  // Tek kullanımlık onay belirteci: pencere açılınca ve her denemeden sonra yenilenir (sunucu her denemede tüketir).
  const prepare = async () => {
    setToken(null);
    try {
      const r = await post<{ token: string }>('/system/backups/restore/prepare', { backupId: backup.id });
      setToken(r.token);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    void prepare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backup.id]);

  const valid = !!token && !!password && understood && (!totpEnabled || /^\d{6}$/.test(totp));

  const submit = async () => {
    setBusy(true);
    setFieldErr({});
    setError(null);
    try {
      await post('/system/backups/restore', { backupId: backup.id, token, password, ...(totpEnabled ? { totp } : {}) });
      toast.success(t('started'));
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setFieldErr({ password: e.body.fields.password, totp: e.body.fields.totp });
      else setError(errorText(e));
      void prepare();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      tone="danger"
      size="md"
      icon={<ShieldAlert />}
      title={t('title', { date: d.dateTime(backup.createdAt) })}
      description={t('description')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={!valid} onClick={() => void submit()}>
            {t('submit')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm">
          <li>{t('points.lost', { date: d.dateTime(backup.createdAt) })}</li>
          <li>{t('points.duration')}</li>
          <li>{t('points.relogin')}</li>
          <li>{t('points.emergency')}</li>
        </ul>
        <Field label={t('password')} error={fieldErr.password}>
          {(id, dsc) => (
            <PasswordInput id={id} aria-describedby={dsc} aria-invalid={!!fieldErr.password} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        {totpEnabled && (
          <Field label={t('totp')} error={fieldErr.totp}>
            {(id, dsc) => (
              <Input
                id={id}
                aria-describedby={dsc}
                aria-invalid={!!fieldErr.totp}
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                className="text-center tracking-[0.4em]"
              />
            )}
          </Field>
        )}
        <Checkbox label={t('understood')} checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
        {error && <Alert>{error}</Alert>}
      </div>
    </Dialog>
  );
}
