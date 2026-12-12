import { SUPPORT_CATEGORIES, type SupportCategory, type SupportTicketDto } from '@vrumbora/contracts';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { rideEvents } from '../../lib/ride-events';
import { Card, Chip } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field, Screen, Title } from '../ui';

type View_ = { kind: 'list' } | { kind: 'new'; rideId?: string } | { kind: 'thread'; id: string };

/** Help: the person's requests to the support team, a new request, and each conversation. */
export function SupportScreen() {
  const params = useLocalSearchParams<{ rideId?: string }>();
  const [view, setView] = useState<View_>(params.rideId ? { kind: 'new', rideId: params.rideId } : { kind: 'list' });
  useEffect(() => {
    if (params.rideId) setView({ kind: 'new', rideId: params.rideId });
  }, [params.rideId]);
  return (
    <Screen>
      {view.kind === 'list' ? (
        <TicketList onOpen={(id) => setView({ kind: 'thread', id })} onNew={() => setView({ kind: 'new' })} />
      ) : view.kind === 'new' ? (
        <NewTicket rideId={view.rideId} onDone={(id) => setView(id ? { kind: 'thread', id } : { kind: 'list' })} />
      ) : (
        <Thread id={view.id} onBack={() => setView({ kind: 'list' })} />
      )}
    </Screen>
  );
}

function TicketList({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<SupportTicketDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      setItems(await api.supportTickets());
      setError(null);
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }, [t]);
  useEffect(() => {
    void load();
    return rideEvents.subscribe('notification.new', () => void load());
  }, [load]);
  return (
    <ScrollView
      contentContainerStyle={{ gap: 12, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <Title>{t('support.title')}</Title>
      <Button title={t('support.newRequest')} onPress={onNew} />
      <ErrorText>{error}</ErrorText>
      {items?.length === 0 ? <Body muted>{t('support.empty')}</Body> : null}
      {items?.map((x) => (
        <Pressable key={x.id} accessibilityRole="button" onPress={() => onOpen(x.id)}>
          <Card highlight={x.status === 'ANSWERED' ? colors.brand : undefined}>
            <Text style={styles.subject}>{x.subject}</Text>
            <Body muted>
              {t(`support.categories.${x.category}`)} · {t(`support.status.${x.status}`)} · {new Date(x.lastMessageAt).toLocaleDateString(i18n.language)}
            </Body>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function NewTicket({ rideId, onDone }: { rideId?: string; onDone: (id?: string) => void }) {
  const { t } = useTranslation();
  const [category, setCategory] = useState<SupportCategory>(rideId ? 'RIDE' : 'OTHER');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await api.createTicket({ category, subject: subject.trim(), body: body.trim(), ...(rideId ? { rideId } : {}) });
      onDone(created.id);
    } catch (e) {
      setError(errorMessage(t, e));
      setBusy(false);
    }
  };
  return (
    <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <Title>{rideId ? t('support.aboutTrip') : t('support.newRequest')}</Title>
      <Text style={styles.caption}>{t('support.category')}</Text>
      <View style={styles.chips}>
        {SUPPORT_CATEGORIES.map((c) => (
          <Chip key={c} label={t(`support.categories.${c}`)} on={category === c} onPress={() => setCategory(c)} />
        ))}
      </View>
      <Field label={t('support.subject')} value={subject} onChangeText={setSubject} maxLength={120} />
      <Field label={t('support.message')} value={body} onChangeText={setBody} multiline maxLength={2000} style={{ minHeight: 110, textAlignVertical: 'top' }} />
      <Button title={t('support.send')} onPress={() => void send()} loading={busy} disabled={subject.trim().length < 3 || body.trim().length < 1} />
      <Button title={t('support.back')} variant="secondary" onPress={() => onDone()} />
      <ErrorText>{error}</ErrorText>
    </ScrollView>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const [ticket, setTicket] = useState<SupportTicketDto | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setTicket(await api.supportTicket(id));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }, [id, t]);
  useEffect(() => {
    void load();
    return rideEvents.subscribe('notification.new', () => void load());
  }, [load]);
  const act = async (fn: () => Promise<SupportTicketDto>) => {
    setBusy(true);
    setError(null);
    try {
      setTicket(await fn());
      setReply('');
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <Pressable accessibilityRole="button" onPress={onBack}>
        <Text style={styles.link}>‹ {t('support.back')}</Text>
      </Pressable>
      {ticket ? (
        <>
          <Title>{ticket.subject}</Title>
          <Body muted>
            {t(`support.categories.${ticket.category}`)} · {t(`support.status.${ticket.status}`)}
          </Body>
          {ticket.messages.map((m) => (
            <View key={m.id} style={[styles.bubble, m.author === 'USER' ? styles.mine : styles.theirs]}>
              <Text style={styles.author}>
                {m.author === 'USER' ? t('support.you') : t('support.team')} · {new Date(m.createdAt).toLocaleString(i18n.language)}
              </Text>
              <Text style={styles.msg}>{m.body}</Text>
            </View>
          ))}
          {ticket.status !== 'RESOLVED' ? (
            <>
              <Field label={t('support.reply')} value={reply} onChangeText={setReply} multiline maxLength={2000} style={{ minHeight: 80, textAlignVertical: 'top' }} />
              <Button title={t('support.send')} onPress={() => void act(() => api.replyTicket(id, reply.trim()))} loading={busy} disabled={!reply.trim()} />
              <Button title={t('support.close')} variant="secondary" onPress={() => void act(() => api.closeTicket(id))} disabled={busy} />
            </>
          ) : null}
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  subject: { fontSize: 16, fontWeight: '600', color: colors.text },
  caption: { color: colors.muted, fontSize: 13 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  link: { color: colors.brand, fontWeight: '600' },
  bubble: { padding: 12, borderRadius: 12, gap: 4, maxWidth: '90%' },
  mine: { alignSelf: 'flex-end', backgroundColor: '#F0F5FF' },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  author: { fontSize: 12, color: colors.muted },
  msg: { fontSize: 15, color: colors.text },
});
