import { Tabs } from 'expo-router/js-tabs';
import { useTranslation } from 'react-i18next';
import { colors } from '../../components/ui';

/**
 * Driver Mode navigation stack. Reachable only after the server issued a DRIVER-mode
 * token. Background location tracking will start here (Phase 4) and only while online.
 */
export default function DriverLayout() {
  const { t } = useTranslation();
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.driver }}>
      <Tabs.Screen name="index" options={{ title: t('modes.driver') }} />
      <Tabs.Screen name="account" options={{ title: t('passenger.account') }} />
    </Tabs>
  );
}
