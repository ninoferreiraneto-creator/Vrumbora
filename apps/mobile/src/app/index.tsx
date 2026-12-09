import { AppMode } from '@vrumbora/contracts';
import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { colors } from '../components/ui';
import { useSession } from '../session/SessionProvider';

/** Entry point: sends the user to the navigator matching their session and mode. */
export default function Index() {
  const { state } = useSession();
  if (state.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={colors.brand} />
      </View>
    );
  }
  if (state.status === 'signedOut') return <Redirect href="/sign-in" />;
  return <Redirect href={state.me.activeMode === AppMode.DRIVER ? '/driver' : '/passenger'} />;
}
