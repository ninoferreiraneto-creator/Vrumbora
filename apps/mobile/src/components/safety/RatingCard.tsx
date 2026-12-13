import { DRIVER_RATING_TAGS, PASSENGER_RATING_TAGS, type RatingTag, type RideDto } from '@vrumbora/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Card, Chip } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field } from '../ui';

/** After a completed ride: each side rates the other, once. */
export function RatingCard({ ride }: { ride: RideDto }) {
  const { t } = useTranslation();
  const asDriver = ride.viewer === 'DRIVER';
  const [stars, setStars] = useState(0);
  const [tags, setTags] = useState<RatingTag[]>([]);
  const [comment, setComment] = useState('');
  const [given, setGiven] = useState<number | null>(ride.myRating);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = (asDriver ? ride.passenger?.firstName : ride.driver?.firstName) ?? '';
  if (given !== null) return <Body muted>{t('rating.yourRating', { stars: given })}</Body>;

  const options: readonly RatingTag[] = asDriver ? PASSENGER_RATING_TAGS : DRIVER_RATING_TAGS;
  const toggle = (tag: RatingTag) => setTags((cur) => (cur.includes(tag) ? cur.filter((x) => x !== tag) : cur.length < 6 ? [...cur, tag] : cur));
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.rateRide(ride.id, asDriver ? 'DRIVER' : 'PASSENGER', { stars, tags, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      setGiven(stars);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text style={styles.title}>{asDriver ? t('rating.ratePassenger', { name }) : t('rating.rateDriver', { name })}</Text>
      <View style={styles.stars} accessibilityRole="adjustable" accessibilityValue={{ min: 0, max: 5, now: stars }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} accessibilityRole="button" accessibilityLabel={`${n} ★`} hitSlop={6}>
            <Text style={[styles.star, { color: n <= stars ? '#F59E0B' : colors.border }]}>★</Text>
          </Pressable>
        ))}
      </View>
      {stars > 0 ? (
        <>
          <View style={styles.tags}>
            {options.map((tag) => (
              <Chip key={tag} label={t(`rating.tags.${tag}`)} on={tags.includes(tag)} onPress={() => toggle(tag)} />
            ))}
          </View>
          <Field label={t('rating.comment')} value={comment} onChangeText={setComment} maxLength={500} multiline />
          <Button title={t('rating.send')} variant={asDriver ? 'driver' : 'primary'} loading={busy} onPress={() => void send()} />
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700' },
  stars: { flexDirection: 'row', gap: 10 },
  star: { fontSize: 36 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
