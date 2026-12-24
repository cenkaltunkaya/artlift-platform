import { useTranslations } from 'use-intl';
import { LEGAL } from '../config';
import { Button, Row } from '../ui/kit';
import { openWeb } from './web-link';

/** mobil-23 — "Gizlilik politikası" ve "Destek" (herkese açık sayfalar; oturum gerekmez). Ben ve giriş ekranında. */
export function LegalLinks({ supportToo = true }: { supportToo?: boolean }) {
  const t = useTranslations('mobile.legal');
  return (
    <Row wrap style={{ justifyContent: 'center' }}>
      <Button small variant="ghost" title={`${t('privacy')} ↗`} onPress={() => void openWeb(LEGAL.privacy)} testID="legal-privacy" />
      {supportToo && <Button small variant="ghost" title={`${t('support')} ↗`} onPress={() => void openWeb(LEGAL.support)} testID="legal-support" />}
    </Row>
  );
}
