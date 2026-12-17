import { useTranslations } from 'use-intl';
import { MeScreen } from '../../../src/components/me';

export default function PortalMe() {
  const t = useTranslations('mobile.portal');
  return <MeScreen webLinks={[{ label: t('webHint'), path: '/portal' }]} />;
}
