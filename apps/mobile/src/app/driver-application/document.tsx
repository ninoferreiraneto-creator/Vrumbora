import { KYC_UPLOAD_CONTENT_TYPES, type RequestDocumentUploadDto } from '@vrumbora/contracts';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Body, Button, ErrorText, Field, colors } from '../../components/ui';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { localized, useDriverApplication } from '../../lib/use-driver-application';

type ContentType = RequestDocumentUploadDto['contentType'];
const isAllowed = (m: string | null | undefined): m is ContentType =>
  !!m && (KYC_UPLOAD_CONTENT_TYPES as readonly string[]).includes(m);

/** Upload one document: camera, gallery or PDF; the server verifies the file after upload. */
export default function DocumentUploadScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { typeId, vehicleId } = useLocalSearchParams<{ typeId: string; vehicleId?: string }>();
  const { state } = useDriverApplication();
  const requirement =
    state.status === 'ready'
      ? state.app.requirements.find((r) => r.documentType.id === typeId && (r.vehicleId ?? '') === (vehicleId ?? ''))
      : undefined;
  const [expiresOn, setExpiresOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const needsExpiry = requirement?.documentType.requiresExpiry ?? false;
  const accepts = (type: string) => !requirement?.documentType.contentTypes || requirement.documentType.contentTypes.includes(type);
  const expiryOk = !needsExpiry || /^\d{4}-\d{2}-\d{2}$/.test(expiresOn);

  const send = async (fileUri: string, mimeType: string | null | undefined) => {
    if (!requirement) return;
    if (!isAllowed(mimeType)) {
      setError(t('errors.FILE_TYPE_NOT_ALLOWED'));
      return;
    }
    if (!expiryOk) {
      setError(t('onboarding.expiryInvalid'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.uploadDocument({
        documentTypeId: requirement.documentType.id,
        vehicleId: requirement.vehicleId,
        fileUri,
        contentType: mimeType,
        ...(needsExpiry ? { expiresOn } : {}),
      });
      router.back();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const fromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setError(t('onboarding.permissionDenied'));
    // quality < 1 makes the picker re-encode to JPEG (no HEIC surprises on iOS).
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    const asset = res.canceled ? undefined : res.assets[0];
    if (asset) await send(asset.uri, asset.mimeType ?? 'image/jpeg');
  };

  const fromGallery = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    const asset = res.canceled ? undefined : res.assets[0];
    if (asset) await send(asset.uri, asset.mimeType ?? 'image/jpeg');
  };

  const fromFiles = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    const asset = res.canceled ? undefined : res.assets[0];
    if (asset) await send(asset.uri, asset.mimeType ?? 'application/pdf');
  };

  if (!requirement) return null;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{localized(requirement.documentType.name, i18n.language)}</Text>
      {needsExpiry ? (
        <Field
          label={t('onboarding.expiresOn')}
          value={expiresOn}
          onChangeText={setExpiresOn}
          placeholder="2030-12-31"
          keyboardType="numbers-and-punctuation"
          maxLength={10}
        />
      ) : null}
      {busy ? <Body muted>{t('onboarding.uploading')}</Body> : null}
      <Button variant="driver" title={t('onboarding.takePhoto')} onPress={fromCamera} disabled={busy || !expiryOk} />
      <Button variant="secondary" title={t('onboarding.choosePhoto')} onPress={fromGallery} disabled={busy || !expiryOk} />
      {accepts('application/pdf') ? (
        <Button variant="secondary" title={t('onboarding.choosePdf')} onPress={fromFiles} disabled={busy || !expiryOk} />
      ) : null}
      <ErrorText>{error}</ErrorText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14, backgroundColor: colors.bg },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
});
