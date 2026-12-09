import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

export default function DriverApplicationLayout() {
  const { t } = useTranslation();
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: t('onboarding.title') }} />
      <Stack.Screen name="vehicle" options={{ title: t('onboarding.addVehicle'), presentation: 'modal' }} />
      <Stack.Screen name="document" options={{ title: t('onboarding.documents'), presentation: 'modal' }} />
    </Stack>
  );
}
