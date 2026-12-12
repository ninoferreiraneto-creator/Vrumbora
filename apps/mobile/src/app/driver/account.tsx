import { DriverLedgerCard } from '../../components/wallet/DriverLedgerCard';
import { AccountScreen } from '../../components/AccountScreen';
import { DriverTrustCard } from '../../components/trust/DriverTrustCard';

export default function DriverAccount() {
  return (
    <AccountScreen>
      <DriverLedgerCard />
      <DriverTrustCard />
    </AccountScreen>
  );
}
