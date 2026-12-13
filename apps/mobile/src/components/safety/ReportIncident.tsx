import { REPORTABLE_INCIDENT_TYPES, type ReportIncidentInput } from '@vrumbora/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Card, Chip } from '../rides/parts';
import { Body, Button, ErrorText, Field } from '../ui';

type ReportType = ReportIncidentInput['type'];

/** A non-emergency report to the safety team (after or during a ride). */
export function ReportIncident({ rideId }: { rideId?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<ReportType | null>(null);
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (sent) return <Body muted>{t('safety.reportSent')}</Body>;
  if (!open) return <Button title={t('safety.reportIssue')} variant="secondary" onPress={() => setOpen(true)} />;

  const send = async () => {
    if (!type) return;
    setBusy(true);
    setError(null);
    try {
      await api.reportIncident({ type, description: text.trim(), ...(rideId ? { rideId } : {}) });
      setSent(true);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Body>{t('safety.reportIssue')}</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {REPORTABLE_INCIDENT_TYPES.map((k) => (
          <Chip key={k} label={t(`safety.reportType.${k}`)} on={type === k} onPress={() => setType(k)} />
        ))}
      </View>
      <Field label={t('safety.reportPlaceholder')} value={text} onChangeText={setText} maxLength={2000} multiline />
      <Button title={t('common.send')} disabled={!type || text.trim().length < 5} loading={busy} onPress={() => void send()} />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
