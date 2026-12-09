import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, ErrorText, Field, Screen, Title } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { useSession } from '../../session/SessionProvider';

export default function Verify() {
  const { t } = useTranslation();
  const { phone = '', resendAfter = '30' } = useLocalSearchParams<{ phone: string; resendAfter: string }>();
  const { verifyOtp, requestOtp } = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(Number(resendAfter));

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [secondsLeft]);

  const onVerify = async (value = code) => {
    setBusy(true);
    setError('');
    try {
      // On success the session state changes and the root guards route to Passenger Mode.
      await verifyOtp(phone, value);
    } catch (e) {
      setError(errorMessage(t, e));
      setBusy(false);
    }
  };

  const onResend = async () => {
    setError('');
    try {
      const res = await requestOtp(phone);
      setSecondsLeft(res.resendAfterSec);
    } catch (e) {
      setError(errorMessage(t, e));
    }
  };

  return (
    <Screen>
      <Title>{t('auth.otpTitle')}</Title>
      <Body muted>{t('auth.otpSubtitle', { phone })}</Body>
      <Field
        label={t('auth.otpTitle')}
        value={code}
        onChangeText={(v) => {
          const digits = v.replace(/\D/g, '').slice(0, 6);
          setCode(digits);
          if (digits.length === 6) void onVerify(digits);
        }}
        keyboardType="number-pad"
        autoComplete="sms-otp"
        textContentType="oneTimeCode"
        maxLength={6}
        autoFocus
        style={{ letterSpacing: 8, fontSize: 24 }}
      />
      <ErrorText>{error}</ErrorText>
      <Button title={t('auth.verify')} onPress={() => onVerify()} loading={busy} disabled={code.length !== 6} />
      <Button
        variant="secondary"
        title={secondsLeft > 0 ? t('auth.resendIn', { seconds: secondsLeft }) : t('auth.resend')}
        onPress={onResend}
        disabled={secondsLeft > 0}
      />
    </Screen>
  );
}
