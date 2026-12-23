'use client';
import { Zap } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { QuickMenuEditor } from '@/components/quick-menu-editor';
import { useQuickCreate } from '@/components/quick-create';
import { BackLink } from '@/components/registry/back-link';
import { EmptyState, PageHeader } from '@/components/ui/misc';

/** Ayarlar > Hızlı menü (Cenk 23.12): kişisel; Ayarlar'ı göremeyen teknisyen Profilim'den açar. */
export default function QuickMenuSettingsPage() {
  const t = useTranslations('quickMenu');
  const tn = useTranslations('nav');
  const quick = useQuickCreate();
  return (
    <div className="flex flex-col gap-5 pb-20">
      <div>
        <BackLink href="/settings">{tn('settings')}</BackLink>
        <PageHeader icon={<Zap />} title={t('title')} description={t('description')} />
      </div>
      {quick ? <QuickMenuEditor /> : <EmptyState icon={<Zap />} title={t('none')} />}
    </div>
  );
}
