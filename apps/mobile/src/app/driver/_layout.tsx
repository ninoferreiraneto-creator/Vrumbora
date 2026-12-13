import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { colors } from '../../components/ui';

/**
 * Driver Mode navigation stack. Reachable only after the server issued a DRIVER-mode
 * token. Location is tracked only while the driver is online (see lib/driver-location.ts).
 */
export default function DriverLayout() {
  const { t } = useTranslation();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.driver }}>
      <Tabs.Screen name="index" options={{ title: t('modes.driver') }} />
      <Tabs.Screen name="inbox" options={{ title: t('inbox.title') }} />
      <Tabs.Screen name="help" options={{ title: t('support.title') }} />
      <Tabs.Screen name="account" options={{ title: t('passenger.account') }} />
    </Tabs>
  );
}
