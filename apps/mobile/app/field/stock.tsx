import { useTranslations } from 'use-intl';
import { usePackage } from '../../src/field/data';
import { quantityText } from '../../src/field/today-list';
import { useLocale } from '../../src/i18n';
import { Card, Empty, P, Row, Screen } from '../../src/ui/kit';

/** Araç stoğum: salt okunur, fiyatsız (paketten). */
export default function Stock() {
  const t = useTranslations('mobile.field');
  const tu = useTranslations('stock.unit');
  const { locale } = useLocale();
  const p = usePackage();
  const pkg = p.data?.pkg;
  return (
    <Screen>
      <P small muted>{t('stockHint')}</P>
      {pkg?.vehicleDepots.map((d) => <P key={d.id} bold>{d.name}{d.plate ? ` · ${d.plate}` : ''}</P>)}
      {!pkg?.vehicleStock.length && <Empty text={t('stockEmpty')} />}
      {pkg?.vehicleStock.map((s) => (
        <Card key={s.materialId}>
          <Row style={{ justifyContent: 'space-between' }}>
            <P>{s.code} · {s.name}</P>
            <P bold>{quantityText(s.quantity, locale)} {tu(s.unit)}</P>
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
