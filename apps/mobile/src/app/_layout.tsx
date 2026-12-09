import '../lib/i18n';
// Registers the background location task at startup (the OS may wake the app for it).
import '../lib/driver-location';
import { AppMode } from '@vrumbora/contracts';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { SessionProvider, useSession } from '../session/SessionProvider';

/**
 * Root navigator. Three independent navigation trees, each reachable only when the
 * server-confirmed session allows it:
 *   (auth)     signed out
 *   passenger  signed in, Passenger Mode
 *   driver     signed in, Driver Mode (server issued a DRIVER-mode token)
 * Guards are UX only; every driver API call is enforced again on the backend.
 */
function RootNavigator() {
  const { state } = useSession();
  const { i18n } = useTranslation();

  useEffect(() => {
    api.setLocale(i18n.language);
  }, [i18n.language]);

  const signedIn = state.status === 'signedIn';
  const mode = signedIn ? state.me.activeMode : null;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={state.status === 'signedOut'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && mode === AppMode.PASSENGER}>
        <Stack.Screen name="passenger" />
      </Stack.Protected>
      {/* Applying to drive works from either mode (it does not need Driver Mode). */}
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="driver-application" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && mode === AppMode.DRIVER}>
        <Stack.Screen name="driver" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
