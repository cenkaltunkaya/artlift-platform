'use client';
import { useTranslations } from 'next-intl';

/**
 * Eylemin okunur adı. Hata avı H1: çevirisi olmayan eylem ham kod ("workorder.deliver") olarak görünüyordu; artık
 * modül adıyla genel bir ad gösterilir (çeviri eksiksizliği API testi ve i18n denetimiyle korunur).
 */
export function useAuditActionText() {
  const t = useTranslations('audit');
  return (action: string) => {
    if (t.has(`actions.${action}`)) return t(`actions.${action}`);
    const mod = action.split('.')[0] ?? '';
    return t('generic', { module: t.has(`modules.${mod}`) ? t(`modules.${mod}`) : t('modules.other') });
  };
}
