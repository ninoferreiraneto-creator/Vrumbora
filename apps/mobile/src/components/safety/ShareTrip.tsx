import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Body, Button, ErrorText } from '../ui';

/**
 * Creates a live link for this ride, sends it to the trusted circle in the app, and opens the
 * phone's share sheet so it can go to anyone by WhatsApp, SMS…
 */
export function ShareTrip({ rideId }: { rideId: string }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      const circle = await api.trustedCircle().catch(() => null);
      const ids = (circle?.contacts ?? []).filter((c) => c.status === 'ACCEPTED' && c.canReceiveTripShares).map((c) => c.id);
      const link = await api.shareTrip(rideId, { trustedContactIds: ids });
      setDone(true);
      if (link.url) await Share.share({ message: t('safety.shareMessage', { url: link.url }) });
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button title={t('safety.shareTrip')} variant="secondary" loading={busy} onPress={() => void share()} />
      {done ? <Body muted>{t('safety.shareDone')}</Body> : null}
      <ErrorText>{error}</ErrorText>
    </>
  );
}
