'use client';
import { codeFromQr, QR_PERMISSION_REASONS, type QrPermissionKind, type QrPermissionReason } from '@artlift/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, QrCode, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { NeedsInternet } from '@/components/offline-hint';
import { api, post } from '@/lib/api';
import { useOffline } from '@/lib/offline';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';
import type { QrPermissionPage, QrPermissionRow } from '@/lib/qr-permissions';

const MINE_KEY = ['qr-permissions', 'mine'];

/**
 * Ar-Ge tur 6 kalanları (docs/01): QR zorunlu ve kişi atlayamıyorsa "QR okunmuyor mu? Ofisten izin iste". Arızada asansör
 * arızadan bilinir; bakımda asansör kodu yazılır (etiketin altındaki AL-…). Onay gelene kadar 10 sn'de bir sorulur;
 * onaylanınca "QR'sız başlat" (tek seferlik, 12 saat).
 */
export function QrPermissionRequest({ kind, faultId, onUse, disabled }: { kind: QrPermissionKind; faultId?: string; onUse: (r: QrPermissionRow) => void; disabled?: boolean }) {
  const t = useTranslations('qrPermission');
  // QR izni ofisin anlık onayıdır: internet ister.
  const offline = useOffline();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [reason, setReason] = useState<QrPermissionReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mineId, setMineId] = useState<string | null>(null);
  const mine = useQuery({
    queryKey: MINE_KEY,
    queryFn: () => api<QrPermissionPage>('/field/qr-permissions?mine=1&status=ALL&limit=20'),
    refetchInterval: (q) => ((q.state.data?.items ?? []).some((r) => r.id === mineId && r.status === 'PENDING') ? 10_000 : false),
  });
  // Bu iş için en son istek: arızada arıza kimliği, bakımda bu oturumda gönderilen istek.
  const req = (mine.data?.items ?? []).find((r) => (kind === 'FAULT' ? r.kind === 'FAULT' && r.faultId === faultId : r.id === mineId)) ?? null;

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const r = await post<QrPermissionRow>('/field/qr-permissions', { kind, ...(faultId ? { faultId } : { code: codeFromQr(code) }), reason, note: note.trim() });
      setMineId(r.id);
      setOpen(false);
      await qc.invalidateQueries({ queryKey: MINE_KEY });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const status =
    req?.status === 'PENDING' ? (
      <Alert tone="brand">
        <span className="flex items-center gap-2" data-testid="qr-permission-pending">
          <Clock className="size-4 shrink-0" aria-hidden />
          {t('pending')}
        </span>
      </Alert>
    ) : req?.status === 'APPROVED' && req.usable ? (
      <div className="flex flex-col gap-2">
        <Alert tone="success">
          <span className="flex items-center gap-2" data-testid="qr-permission-approved">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />
            {t('approvedForYou')}
          </span>
        </Alert>
        <Button className="h-12 text-base" disabled={disabled} onClick={() => onUse(req)} data-testid="qr-permission-use">
          {t('startWithout')}
        </Button>
      </div>
    ) : req?.status === 'REJECTED' ? (
      <Alert>{req.decisionNote ? t('rejectedNote', { note: req.decisionNote }) : t('rejectedForYou')}</Alert>
    ) : null;

  return (
    <div className="flex flex-col gap-3">
      {status}
      {req?.status !== 'PENDING' && !(req?.status === 'APPROVED' && req.usable) && (
        <Button variant="secondary" className="h-12" disabled={offline} onClick={() => setOpen(true)} data-testid="qr-permission-ask">
          <QrCode className="size-4" aria-hidden />
          {t('ask')}
        </Button>
      )}
      <NeedsInternet />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('askTitle')}
        description={t('askText')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button loading={busy} disabled={!reason || (kind === 'MAINTENANCE' && !code.trim())} onClick={() => void send()} data-testid="qr-permission-send">
              {t('send')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {kind === 'MAINTENANCE' && (
            <Field label={t('code')} hint={t('codeHint')}>
              {(id, d) => <Input id={id} aria-describedby={d} value={code} onChange={(e) => setCode(e.target.value)} placeholder="AL-00012" dir="ltr" className="font-mono uppercase" autoCapitalize="characters" />}
            </Field>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{t('reasonTitle')}</legend>
            <div className="grid gap-2" role="radiogroup">
              {QR_PERMISSION_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => setReason(r)}
                  className={cn('h-12 rounded-lg border px-3 text-start text-sm font-medium', reason === r ? 'border-brand bg-brand-soft text-brand-strong ring-1 ring-brand' : 'border-line bg-surface')}
                >
                  {t(`reason.${r}`)}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label={t('note')}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}</Field>
          {error && <Alert>{error}</Alert>}
        </div>
      </Dialog>
    </div>
  );
}
