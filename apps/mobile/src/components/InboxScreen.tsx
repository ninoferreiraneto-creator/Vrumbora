import type { NotificationDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { rideEvents } from '../lib/ride-events';
import { LinkButton } from './rides/parts';
import { Body, Button, colors, ErrorText, Screen, Title } from './ui';

/** The in-app inbox, shared by both modes: alerts, invitations, shared trips. */
export function InboxScreen() {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState<NotificationDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.notifications();
      setItems(page.items);
      setCursor(page.nextCursor);
      setUnread(page.unread);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      rideEvents.subscribe('notification.new', (n) => {
        setItems((cur) => (cur.some((x) => x.id === n.id) ? cur : [n, ...cur]));
        setUnread((u) => u + 1);
      }),
    [],
  );

  const more = async () => {
    if (!cursor) return;
    const page = await api.notifications(cursor).catch(() => null);
    if (!page) return;
    setItems((cur) => [...cur, ...page.items]);
    setCursor(page.nextCursor);
  };

  const read = (n: NotificationDto) => {
    if (n.readAt) return;
    setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
    setUnread((u) => Math.max(0, u - 1));
    void api.readNotification(n.id).catch(() => undefined);
  };

  const readAll = async () => {
    await api.readAllNotifications().catch(() => undefined);
    setItems((cur) => cur.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })));
    setUnread(0);
  };

  return (
    <Screen>
      <Title>{t('inbox.title')}</Title>
      {unread > 0 ? <Button title={t('inbox.markAll')} variant="secondary" onPress={() => void readAll()} /> : null}
      <ErrorText>{error}</ErrorText>
      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        refreshing={loading}
        onRefresh={() => void load()}
        onEndReached={() => void more()}
        contentContainerStyle={{ gap: 10, paddingVertical: 12 }}
        ListEmptyComponent={loading ? undefined : <Body muted>{t('inbox.empty')}</Body>}
        renderItem={({ item: n }) => {
          const url = typeof n.params.url === 'string' && n.params.url.startsWith('http') ? n.params.url : null;
          const urgent = n.type === 'SOS_CONTACT' || n.type === 'PIN_LOCKED';
          return (
            <Pressable
              onPress={() => read(n)}
              accessibilityRole="button"
              style={[styles.item, !n.readAt && styles.unread, urgent && { borderColor: colors.danger, borderWidth: 2 }]}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.title, urgent && { color: colors.danger }]}>{t(n.titleKey, n.params)}</Text>
                <Text style={styles.body}>{t(n.bodyKey, { ...n.params, url: '' }).replace(/[:\s—-]+$/, '')}</Text>
                {url ? <LinkButton title={t('inbox.open')} url={url} /> : null}
                <Text style={styles.when}>{new Date(n.createdAt).toLocaleString(i18n.language)}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  unread: { backgroundColor: colors.surface },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  when: { fontSize: 12, color: colors.muted },
});
