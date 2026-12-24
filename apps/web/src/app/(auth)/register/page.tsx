'use client';
import { CUSTOMER_ROLE_KEYS, type CustomerRoleKey } from '@artlift/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useDeferredValue, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { Alert } from '@/components/ui/misc';
import { ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useErrorText } from '@/lib/errors';

type CodeInfo = { kind: 'invite' | 'elevator'; roleKey: CustomerRoleKey | null; scopeType: 'BUILDING' | 'CUSTOMER'; name: string; phoneCode?: boolean };
const H = { 'x-requested-with': 'artlift' };

/**
 * Müşteri portalı kaydı: asansördeki QR (rol kişi seçer) veya ofisin verdiği davet kodu (rol koddan gelir).
 * Kayıt onaylanana kadar giriş yapılamaz.
 */
function RegisterForm() {
  const t = useTranslations('register');
  const tErr = useTranslations();
  const params = useSearchParams();
  const errorText = useErrorText();
  const [code, setCode] = useState(params.get('code') ?? params.get('elevator') ?? '');
  const deferred = useDeferredValue(code.trim());
  const [roleKey, setRoleKey] = useState<CustomerRoleKey>('resident');
  const [v, setV] = useState({ firstName: '', lastName: '', phone: '', email: '', password: '' });
  const [kvkk, setKvkk] = useState(false);
  const [kvkkOpen, setKvkkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Denetim guvenlik-20: bina adı oturumsuz kod sorgusunda gelmez; kayıt gönderilince öğrenilir.
  const [place, setPlace] = useState('');
  // Denetim guvenlik-02: firma ayarı açıksa numaraya SMS ile gelen kod girilmeden başvuru oluşmaz.
  const [smsCode, setSmsCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const info = useQuery({
    queryKey: ['register-code', deferred],
    queryFn: async () => {
      const r = await fetch(`/api/v1/public/portal/code/${encodeURIComponent(deferred)}`, { headers: H });
      return r.ok ? ((await r.json()) as CodeInfo) : null;
    },
    enabled: deferred.length >= 4,
    retry: false,
  });

  const needPhoneCode = info.data?.phoneCode === true;
  const sendCode = async () => {
    setCodeBusy(true);
    setError(null);
    setFields({});
    try {
      await post('/public/portal/register/code', { code, phone: v.phone });
      setCodeSent(true);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setFields(e.body.fields);
      else setError(errorText(e));
    } finally {
      setCodeBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const r = await post<{ place?: string }>('/public/portal/register', { code, roleKey: info.data?.kind === 'elevator' ? roleKey : undefined, ...v, kvkk, ...(needPhoneCode ? { smsCode } : {}) });
      setPlace(r?.place ?? '');
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.body.fields) setFields(e.body.fields);
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const err = (k: string) => fields[k];
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });

  if (done) {
    return (
      <AuthShell title={t('doneTitle')}>
        <div className="flex flex-col items-center gap-4 text-center">
          <Clock className="size-10 text-brand" aria-hidden />
          <p>{info.data?.roleKey === 'building_manager' || roleKey === 'building_manager' ? t('doneManager') : t('doneText')}</p>
          {place && (
            <p className="text-sm text-muted" data-testid="register-place">
              {t('donePlace', { name: place })}
            </p>
          )}
          <Link href="/login" className="font-medium text-brand hover:underline">
            {t('toLogin')}
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('title')} subtitle={t('subtitle')}>
      <div className="flex flex-col gap-4">
        {error && <Alert>{error}</Alert>}
        <Field label={t('code')} hint={t('codeHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" className="font-code uppercase" autoCapitalize="characters" autoComplete="off" />}
        </Field>
        {info.data ? (
          <Alert tone="success">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              {info.data.kind === 'invite' ? t('forInvite', { name: info.data.name, role: t(`role.${info.data.roleKey}`) }) : info.data.name ? t('forBuilding', { name: info.data.name }) : t('codeValid')}
            </span>
          </Alert>
        ) : (
          deferred.length >= 4 && info.isFetched && <Alert tone="warning">{t('codeNotFound')}</Alert>
        )}
        {info.data?.kind === 'elevator' && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('whoAreYou')}</legend>
            <div className="grid gap-2" role="radiogroup">
              {CUSTOMER_ROLE_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={roleKey === k}
                  onClick={() => setRoleKey(k)}
                  className={cn('rounded-lg border px-3 py-2 text-start text-sm', roleKey === k ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line')}
                >
                  <span className="block font-medium">{t(`role.${k}`)}</span>
                  <span className="block text-[0.8125rem] text-muted">{t(`roleHint.${k}`)}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('firstName')} error={err('firstName')}>{(id) => <Input id={id} value={v.firstName} onChange={set('firstName')} autoComplete="given-name" />}</Field>
          <Field label={t('lastName')} error={err('lastName')}>{(id) => <Input id={id} value={v.lastName} onChange={set('lastName')} autoComplete="family-name" />}</Field>
        </div>
        <Field label={t('phone')} error={err('phone')} hint={t('phoneHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} type="tel" inputMode="tel" dir="ltr" placeholder="05XX XXX XX XX" value={v.phone} onChange={set('phone')} autoComplete="tel" />}
        </Field>
        {needPhoneCode && (
          <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <p className="text-sm text-muted">{codeSent ? t('phoneCodeSent') : t('phoneCodeText')}</p>
            <Button type="button" variant="secondary" data-testid="register-send-code" loading={codeBusy} disabled={v.phone.replace(/\D/g, '').length < 10} onClick={sendCode}>
              {codeSent ? t('phoneCodeResend') : t('phoneCodeSend')}
            </Button>
            {codeSent && (
              <Field label={t('phoneCode')} error={err('smsCode')}>
                {(id) => (
                  <Input id={id} data-testid="register-sms-code" value={smsCode} onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.4em]" />
                )}
              </Field>
            )}
          </div>
        )}
        <Field label={t('email')} error={err('email')}>{(id) => <Input id={id} type="email" dir="ltr" value={v.email} onChange={set('email')} autoComplete="email" />}</Field>
        <Field label={t('password')} error={err('password')} hint={t('passwordHint')}>
          {(id, d) => <PasswordInput id={id} aria-describedby={d} value={v.password} onChange={set('password')} autoComplete="new-password" />}
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={kvkk} onChange={(e) => setKvkk(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
          <span>
            {t.rich('kvkk', { link: (c) => <button type="button" onClick={() => setKvkkOpen(true)} className="font-medium text-brand underline-offset-2 hover:underline">{c}</button> })}
            {err('kvkk') && <span className="block text-danger">{tErr.has(err('kvkk')!) ? tErr(err('kvkk')!) : ''}</span>}
          </span>
        </label>
        <Button className="h-11" loading={busy} disabled={!info.data || !kvkk || (needPhoneCode && smsCode.length !== 6)} onClick={submit}>
          {t('submit')}
        </Button>
        <p className="text-center text-sm text-muted">
          {t('haveAccount')}{' '}
          <Link href="/login" className="font-medium text-brand hover:underline">
            {t('toLogin')}
          </Link>
        </p>
      </div>
      <Dialog open={kvkkOpen} onOpenChange={setKvkkOpen} title={t('kvkkTitle')} size="md">
        <div className="max-h-[60vh] overflow-y-auto text-sm whitespace-pre-line">{t('kvkkText')}</div>
      </Dialog>
    </AuthShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
