'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Lock, Mail, MessageSquareText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { PushDeviceCard } from '@/components/messages/push-card';
import { BackLink } from '@/components/registry/back-link';
import { Badge, Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/misc';
import { SwitchRow } from '@/components/ui/switch';
import { api, put } from '@/lib/api';
import { useErrorText } from '@/lib/errors';
import type { Preferences } from '@/lib/messages';

const KEY = ['me', 'notification-preferences'] as const;

/** Kategori × kanal tercihleri. Personel: anlık bildirim (acil kilitli). Portal kullanıcısı: kendine giden e-postalar. */
function PreferencesCard({ prefs }: { prefs: Preferences }) {
  const t = useTranslations('notificationPrefs');
  const tc = useTranslations('notificationCategories');
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const customer = prefs.side === 'CUSTOMER';
  const set = async (category: string, channel: 'PUSH' | 'EMAIL', enabled: boolean) => {
    setBusy(category);
    try {
      qc.setQueryData(KEY, await put<Preferences>('/me/notification-preferences', { items: [{ category, channel, enabled }] }));
      toast.success(t('saved'));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader icon={customer ? <Mail /> : <Bell />} title={customer ? t('emailTitle') : t('categoriesTitle')} description={customer ? t('emailText') : t('categoriesText')} />
      <div className="flex flex-col gap-2.5 p-5">
        {prefs.items.map((i) => (
          <SwitchRow
            key={i.category}
            label={tc(`${i.category}.title`)}
            description={tc(`${i.category}.description`)}
            checked={i.enabled}
            disabled={i.locked}
            busy={busy === i.category}
            badge={
              i.locked && (
                <Badge tone="danger">
                  <Lock className="size-3" aria-hidden />
                  {t('locked')}
                </Badge>
              )
            }
            onChange={(v) => void set(i.category, i.channel, v)}
          />
        ))}
        {!customer && <p className="text-[0.8125rem] text-muted">{t('bellNote')}</p>}
        {customer && <p className="text-[0.8125rem] text-muted">{t('customerNote')}</p>}
      </div>
    </Card>
  );
}

/**
 * ekran-portal-16 (24.12.2026 denetim): müşterilerin çoğunun e-postası yok; asıl haber SMS ve uygulama bildirimiyle gider.
 * Bu kart yalnız bilgi verir: hangi SMS'lerin geldiğini ve nasıl durdurulacağını söyler (kapatma seçeneği Cenk kararı bekliyor).
 */
const SMS_ITEMS = ['onTheWay', 'unsigned', 'quote', 'receipt', 'announcement'] as const;
function CustomerSmsCard() {
  const t = useTranslations('notificationPrefs.sms');
  return (
    <Card data-testid="sms-info">
      <CardHeader icon={<MessageSquareText />} title={t('title')} description={t('text')} />
      <div className="flex flex-col gap-3 p-5">
        <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm text-ink">
          {SMS_ITEMS.map((k) => (
            <li key={k}>{t(`items.${k}`)}</li>
          ))}
        </ul>
        <p className="text-[0.8125rem] text-muted">{t('stopNote')}</p>
        <p className="text-[0.8125rem] text-muted">{t('appNote')}</p>
      </div>
    </Card>
  );
}

export default function NotificationPreferencesPage() {
  const t = useTranslations('notificationPrefs');
  const q = useQuery({ queryKey: KEY, queryFn: () => api<Preferences>('/me/notification-preferences') });
  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href="/profile">{t('back')}</BackLink>
        <PageHeader icon={<Bell />} title={t('title')} description={q.data?.side === 'CUSTOMER' ? t('descriptionCustomer') : t('description')} />
      </div>
      {!q.data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          {q.data.side === 'COMPANY' && <PushDeviceCard />}
          {q.data.side === 'CUSTOMER' && <CustomerSmsCard />}
          <PreferencesCard prefs={q.data} />
        </>
      )}
    </div>
  );
}
