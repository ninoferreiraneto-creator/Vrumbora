import { useTranslation } from 'react-i18next';
import { Body, Screen, Title } from '../../components/ui';

export default function PassengerHome() {
  const { t } = useTranslation();
  return (
    <Screen>
      <Title>{t('passenger.homeTitle')}</Title>
      <Body muted>{t('passenger.homeSubtitle')}</Body>
    </Screen>
  );
}
