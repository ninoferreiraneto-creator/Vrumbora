import { AppMode } from '@vrumbora/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { errorMessage } from '../lib/errors';
import { useMe, useSession } from '../session/SessionProvider';
import { Body, Button, ErrorText } from './ui';

/**
 * Shown in both modes. The Driver option appears only if the server lists DRIVER in
 * `availableModes`; even then, the server re-checks approval before switching.
 */
export function ModeSwitchCard() {
  const { t } = useTranslation();
  const me = useMe();
  const { switchMode } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const target = me.activeMode === AppMode.DRIVER ? AppMode.PASSENGER : AppMode.DRIVER;
  const allowed = me.availableModes.includes(target);

  const onPress = async () => {
    setBusy(true);
    setError('');
    try {
      await switchMode(target);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) {
    return (
      <View style={{ gap: 8 }}>
        <Body muted>{t('modes.driverLocked')}</Body>
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Button
        title={target === AppMode.DRIVER ? t('modes.switchToDriver') : t('modes.switchToPassenger')}
        onPress={onPress}
        loading={busy}
        variant={target === AppMode.DRIVER ? 'driver' : 'primary'}
      />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
