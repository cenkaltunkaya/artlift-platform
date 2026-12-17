import { useTranslations } from 'use-intl';
import { MeScreen } from '../../../src/components/me';

export default function FieldMe() {
  const t = useTranslations('mobile.field.me');
  return <MeScreen webLinks={[{ label: t('webHint'), path: '/me' }]} />;
}
