import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { MeScreen } from '../../../src/components/me';
import { officeLinks } from '../../../src/office/web-links';

/** Diğer: uzun işler "Web'de aç" (Karar 4) + profil, dil, bildirim, çıkış. mobil-26: bağlantılar yetkiye göre süzülür. */
export default function OfficeMore() {
  const t = useTranslations('mobile.office.web');
  const { session } = useApp();
  const perms = session.status === 'signedIn' ? session.me.permissions : [];
  return <MeScreen webLinks={officeLinks(perms).map((l) => ({ label: t(l.key), path: l.path }))} />;
}
