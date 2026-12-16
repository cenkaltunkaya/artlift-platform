'use client';
import { MessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/misc';
import { post } from '@/lib/api';
import { useErrorText } from '@/lib/errors';

type Result =
  | { ok: true; provider: 'console' | 'verimor'; phone: string }
  | { ok: false; provider: 'console' | 'verimor'; phone: string; status: number | null; detail: string };

/** Sağlayıcının bilinen hata kodları için sade açıklama; bilinmeyende kod olduğu gibi gösterilir. */
const KNOWN = ['INVALID_SOURCE_ADDRESS', 'WRONG_PASSWORD', 'NETWORK_ERROR', 'IP'] as const;
function hintKey(r: Extract<Result, { ok: false }>): (typeof KNOWN)[number] | null {
  if (r.detail.includes('INVALID_SOURCE_ADDRESS')) return 'INVALID_SOURCE_ADDRESS';
  if (r.detail === 'NETWORK_ERROR') return 'NETWORK_ERROR';
  if (/izinli IP|IP/i.test(r.detail)) return 'IP';
  if (r.status === 401 || /PASSWORD|USERNAME/i.test(r.detail)) return 'WRONG_PASSWORD';
  return null;
}

export function SmsTestCard() {
  const t = useTranslations('smsTest');
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      setResult(await post<Result>('/settings/sms-test'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader icon={<MessageSquare />} title={t('title')} description={t('text')} />
      <div className="flex flex-col gap-3 p-5">
        <div>
          <Button onClick={send} disabled={busy}>
            {busy ? t('sending') : t('send')}
          </Button>
        </div>
        {result?.ok && (
          <p role="status" className="text-sm text-success">
            {result.provider === 'verimor' ? t('sent', { phone: result.phone }) : t('sentConsole')}
          </p>
        )}
        {result && !result.ok && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft p-3 text-sm">
            <p className="font-semibold text-danger">{t('failed')}</p>
            {hintKey(result) && <p className="mt-1">{t(`hints.${hintKey(result)!}`)}</p>}
            <p className="mt-1 font-mono text-xs text-muted">
              {t('detail')}: {result.status ?? '—'} {result.detail}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
