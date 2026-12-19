import { router } from 'expo-router';
import { useTranslations } from 'use-intl';
import { useApp } from '../../../src/app-state';
import { MeScreen, type AppLink } from '../../../src/components/me';
import { AttendanceCard } from '../../../src/field/attendance-card';

/**
 * Teknisyen "Ben": Günü başlat, uygulama içi işler (Tahsilat al, Araç stoğum) ve web'deki işler ayrı bağlantılar
 * (İzin iste, Harcama gir, diğerleri). Yetkisi olmayana düğme görünmez; sunucu zaten denetler.
 */
export default function FieldMe() {
  const t = useTranslations('mobile.field.mobileToday');
  const { session } = useApp();
  const perms = session.status === 'signedIn' ? session.me.permissions : [];
  const work: AppLink[] = [
    ...(perms.includes('payment.collect') ? [{ label: t('collect'), onPress: () => router.push('/field/payments/new'), testID: 'me-collect' }] : []),
    { label: t('me.stock'), onPress: () => router.push('/field/stock'), testID: 'me-stock' },
  ];
  const web = [
    ...(perms.includes('leave.request') ? [{ label: t('me.leave'), path: '/me/leave/new' }] : []),
    ...(perms.includes('expense.submit') ? [{ label: t('me.expense'), path: '/me/expenses/new' }] : []),
    { label: t('me.otherWeb'), path: '/me' },
  ];
  return <MeScreen top={<AttendanceCard />} work={work} webLinks={web} />;
}
