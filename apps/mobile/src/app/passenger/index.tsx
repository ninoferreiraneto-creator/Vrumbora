import { ActivityIndicator } from 'react-native';
import { BookingFlow } from '../../components/rides/BookingFlow';
import { FinishedRide, PassengerRide } from '../../components/rides/PassengerRide';
import { colors, Screen } from '../../components/ui';
import { useActiveRide } from '../../lib/use-active-ride';

/** Passenger home: book a ride, follow it live, then see what to pay. */
export default function PassengerHome() {
  const { ride, finished, show, dismissFinished } = useActiveRide();
  return (
    <Screen>
      {ride === undefined ? (
        <ActivityIndicator color={colors.brand} />
      ) : finished ? (
        <FinishedRide ride={finished} onDone={dismissFinished} />
      ) : ride ? (
        <PassengerRide ride={ride} onChanged={show} />
      ) : (
        <BookingFlow onRequested={show} />
      )}
    </Screen>
  );
}
