import { useTranslations } from 'use-intl';
import { MeScreen } from '../../../src/components/me';

/** Diğer: uzun işler "Web'de aç" (Karar 4) + profil, dil, bildirim, çıkış. */
export default function OfficeMore() {
  const t = useTranslations('mobile.office.web');
  return (
    <MeScreen
      webLinks={[
        { label: t('approvals'), path: '/staff/approvals' },
        { label: t('unprocessed'), path: '/field-unprocessed' },
        { label: t('maintenance'), path: '/maintenance' },
        { label: t('quotes'), path: '/quotes' },
        { label: t('stock'), path: '/stock/materials' },
        { label: t('reports'), path: '/reports' },
        { label: t('settings'), path: '/settings' },
      ]}
    />
  );
}
