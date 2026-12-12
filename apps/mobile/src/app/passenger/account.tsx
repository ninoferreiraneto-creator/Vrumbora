import { WalletCard } from '../../components/wallet/WalletCard';
import { AccountScreen } from '../../components/AccountScreen';
import { SafetySettingsCard } from '../../components/safety/SafetySettingsCard';

export default function PassengerAccount() {
  return (
    <AccountScreen>
      <WalletCard />
      <SafetySettingsCard />
    </AccountScreen>
  );
}
