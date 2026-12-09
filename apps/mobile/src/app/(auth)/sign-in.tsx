import { router } from 'expo-router';
import { AsYouType } from 'libphonenumber-js';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { Body, Button, ErrorText, Field, Screen, Title } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { useSession } from '../../session/SessionProvider';

export default function SignIn() {
  const { t } = useTranslation();
  const { requestOtp } = useSession();
  const [phone, setPhone] = useState('+');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async () => {
    setBusy(true);
    setError('');
    try {
      const { phoneE164, resendAfterSec } = await requestOtp(phone);
      router.push({ pathname: '/verify', params: { phone: phoneE164, resendAfter: String(resendAfterSec) } });
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ gap: 16 }}>
        <Title>{t('auth.welcomeTitle')}</Title>
        <Body muted>{t('auth.welcomeSubtitle')}</Body>
        <Field
          label={t('auth.phoneLabel')}
          placeholder={t('auth.phonePlaceholder')}
          value={phone}
          onChangeText={(v) => setPhone(new AsYouType().input(v.startsWith('+') ? v : `+${v}`))}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          autoFocus
        />
        <ErrorText>{error}</ErrorText>
        <Button title={t('auth.sendCode')} onPress={onSubmit} loading={busy} disabled={phone.replace(/\D/g, '').length < 8} />
      </KeyboardAvoidingView>
    </Screen>
  );
}
