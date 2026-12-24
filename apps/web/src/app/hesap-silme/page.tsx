'use client';
import { useBrandColor } from '@/lib/brand';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Database, LogIn, Smartphone, Trash2, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { useBranding } from '@/components/auth-shell';
import { CompanyFooter } from '@/components/company-footer';
import { DeleteAccountCard } from '@/components/delete-account';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { LinkButton } from '@/components/ui/button';
import { Alert, Card, CardHeader } from '@/components/ui/misc';

/** Oturum varsa kişinin iki adımlı doğrulama durumu; yoksa null (giriş sayfasına yönlendirmeden). */
async function whoAmI(): Promise<{ totpEnabled: boolean } | null> {
  const r = await fetch('/api/v1/me', { credentials: 'include', headers: { 'x-requested-with': 'artlift' } });
  if (!r.ok) return null;
  const me = (await r.json()) as { user: { totpEnabled: boolean } };
  return { totpEnabled: me.user.totpEnabled };
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader icon={icon} title={title} />
      <div className="p-5 text-sm leading-relaxed">{children}</div>
    </Card>
  );
}

/**
 * Aşama 14 (mimari M.6, Google Play şartı): giriş gerektirmeyen hesap silme bilgi sayfası. Mağaza kayıtlarında bu
 * adres verilir. Uygulamadan ve web'den nasıl silindiğini, neyin silinip neyin saklandığını anlatır; giriş yapmış kişi
 * aynı uçla (POST /me/delete-account) siler veya talep açar.
 */
function AccountDeletionInfo() {
  const t = useTranslations('accountDeletion.public');
  const { data: brand } = useBranding();
  const params = useSearchParams();
  const deleted = params.get('deleted') === '1';
  const me = useQuery({ queryKey: ['public-delete-me'], queryFn: whoAmI, retry: false, enabled: !deleted });
  useBrandColor(brand?.primaryColor);
  const steps = ['1', '2', '3'] as const;

  return (
    <main className="min-h-dvh bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
        <div className="flex items-center justify-between">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={brand?.logoUrl ?? '/logo.svg'} alt={brand?.name ?? 'Artlift'} className="h-10 w-auto dark:rounded-lg dark:bg-white dark:px-2 dark:py-1" />
          <LocaleSwitcher />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1.5 text-base text-muted">{t('intro', { company: brand?.name ?? 'Artlift' })}</p>
        </div>

        {deleted && (
          <Alert tone="success">
            <span className="flex items-center gap-2">
              <CircleCheck className="size-4 shrink-0" aria-hidden />
              {t('deleted')}
            </span>
          </Alert>
        )}

        <Section icon={<Smartphone />} title={t('appTitle')}>
          <ol className="flex flex-col gap-2">
            {steps.map((s) => (
              <li key={s} className="flex gap-3">
                <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-strong">
                  {s}
                </span>
                <span>{t(`appStep.${s}`)}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-muted">{t('webAlso')}</p>
        </Section>

        <Section icon={<Trash2 />} title={t('deletedTitle')}>
          <p>{t('deletedText')}</p>
        </Section>

        <Section icon={<Database />} title={t('keptTitle')}>
          <p>{t('keptText')}</p>
        </Section>

        <Section icon={<UserRound />} title={t('staffTitle')}>
          <p>{t('staffText')}</p>
        </Section>

        {!deleted &&
          (me.data ? (
            <DeleteAccountCard totpEnabled={me.data.totpEnabled} />
          ) : (
            me.isFetched && (
              <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center">
                <p className="flex-1 text-sm">{t('loginText')}</p>
                <LinkButton href={`/login?next=${encodeURIComponent('/hesap-silme')}`} className="h-12 text-base sm:h-10 sm:text-sm">
                  <LogIn className="size-4" aria-hidden />
                  {t('login')}
                </LinkButton>
              </Card>
            )
          ))}
        <p className="text-[0.8125rem] text-muted">{t('legal')}</p>
        <CompanyFooter className="border-t border-line pt-4 pb-4" />
      </div>
    </main>
  );
}

export default function AccountDeletionPublicPage() {
  return (
    <Suspense>
      <AccountDeletionInfo />
    </Suspense>
  );
}
