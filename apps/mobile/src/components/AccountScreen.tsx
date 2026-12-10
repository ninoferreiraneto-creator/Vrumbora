import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useMe, useSession } from '../session/SessionProvider';
import { ModeSwitchCard } from './ModeSwitchCard';
import { Body, Button, Screen, Title } from './ui';

/** Shared account screen, mounted separately inside each mode's navigator. */
export function AccountScreen({ children }: { children?: ReactNode } = {}) {
  const { t } = useTranslation();
  const me = useMe();
  const { logout } = useSession();
  return (
    <Screen>
      <Title>{t('passenger.account')}</Title>
      <View style={{ gap: 4 }}>
        <Body>{me.phoneE164}</Body>
        <Body muted>
          {t(me.activeMode === 'DRIVER' ? 'modes.driver' : 'modes.passenger')}
        </Body>
      </View>
      <ModeSwitchCard />
      {children}
      <View style={{ flex: 1 }} />
      <Button variant="secondary" title={t('common.logout')} onPress={() => void logout()} />
    </Screen>
  );
}
