import { useTranslation } from 'react-i18next';
import { Body, Screen, Title } from '../../components/ui';

export default function DriverHome() {
  const { t } = useTranslation();
  return (
    <Screen>
      <Title>{t('driver.homeTitle')}</Title>
      <Body>{t('driver.offline')}</Body>
      <Body muted>{t('driver.goOnlineSoon')}</Body>
    </Screen>
  );
}
