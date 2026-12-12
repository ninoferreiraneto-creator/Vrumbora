import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { colors } from '../../components/ui';

/** Passenger Mode navigation stack: completely separate from Driver Mode. */
export default function PassengerLayout() {
  const { t } = useTranslation();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.brand }}>
      <Tabs.Screen name="index" options={{ title: t('modes.passenger') }} />
      <Tabs.Screen name="trusted" options={{ title: t('trust.tab') }} />
      <Tabs.Screen name="inbox" options={{ title: t('inbox.title') }} />
      <Tabs.Screen name="help" options={{ title: t('support.title') }} />
      <Tabs.Screen name="account" options={{ title: t('passenger.account') }} />
    </Tabs>
  );
}
