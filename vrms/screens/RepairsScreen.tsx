import { useNetInfo } from '@react-native-community/netinfo';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { TicketRow } from '../components/TicketRow';
import { useQueueCounts } from '../hooks/useQueueCounts';
import { useTicketList } from '../hooks/useTicketList';
import { waitingLabel } from '../sync/overlay';
import { updatedLabel } from '../logic/cacheRules';
import { colors } from '../theme';
import { TicketScreen } from './TicketScreen';

type Props = {
  userId: string;
  /** A ticket to open straight away (a notification tap, AC-16). */
  initialTicketId?: string | null;
  /** Grows when a VRMS push arrives while the app is open: refresh the lists (spec 0035, AC-21). */
  refreshSignal?: number;
  onLoadingChange?: (loading: boolean) => void;
};

type Segment = 'active' | 'history';

// VRMS spec 0035, AC-5, AC-6 and AC-14: the Repairs tab opens on My tickets, with History beside it
export function RepairsScreen({ userId, initialTicketId = null, refreshSignal = 0, onLoadingChange }: Props) {
  const [segment, setSegment] = useState<Segment>('active');
  const [open, setOpen] = useState<{ id: string; fromHistory: boolean } | null>(
    initialTicketId ? { id: initialTicketId, fromHistory: false } : null,
  );
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const net = useNetInfo();

  // History asks the server a moment after typing stops
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const mine = useTicketList(userId, 'mine');
  const history = useTicketList(userId, 'history', search);
  const list = segment === 'active' ? mine : history;
  const offline = list.offline || net.isConnected === false;
  const queue = useQueueCounts(userId);
  const updated = updatedLabel(list.fetchedAt);

  const firstSignal = useRef(refreshSignal);
  const { refresh: refreshMine } = mine;
  const { refresh: refreshHistory } = history;
  useEffect(() => {
    if (refreshSignal === firstSignal.current) return;
    void refreshMine();
    void refreshHistory();
  }, [refreshSignal, refreshMine, refreshHistory]);

  useEffect(() => {
    onLoadingChange?.(list.loading);
  }, [list.loading, onLoadingChange]);

  if (open) {
    return (
      <TicketScreen
        userId={userId}
        ticketId={open.id}
        offline={offline}
        readOnly={open.fromHistory}
        backLabel={open.fromHistory ? 'History' : 'My tickets'}
        onBack={() => {
          setOpen(null);
          void list.refresh();
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.head}>
        <View style={styles.segments} accessibilityRole="tablist">
          {(['active', 'history'] as const).map((key) => {
            const selected = segment === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setSegment(key)}
                style={[styles.segment, selected && styles.segmentSelected]}
              >
                <Text style={[styles.segmentText, selected && styles.segmentTextSelected]}>
                  {key === 'active' ? 'Active' : 'History'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {segment === 'history' ? (
          <TextInput
            accessibilityLabel="Search history by plate or repair number"
            value={typed}
            onChangeText={setTyped}
            placeholder="Plate or repair number"
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={styles.search}
          />
        ) : null}
        {updated ? <Text style={styles.caption}>{updated}</Text> : null}
        {offline ? <Text style={styles.offline}>Offline, showing your last copy</Text> : null}
        {queue.waiting > 0 ? <Text style={styles.offline}>{waitingLabel(queue.waiting)}</Text> : null}
        {queue.refused > 0 ? (
          <Text style={styles.error}>
            {queue.refused === 1 ? '1 change' : `${queue.refused} changes`} not applied: open the ticket to see why
          </Text>
        ) : null}
        {list.error ? <Text style={styles.error}>{list.error}</Text> : null}
      </View>
      <FlatList
        key={segment}
        data={list.tickets}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TicketRow ticket={item} onPress={() => setOpen({ id: item.id, fromHistory: segment === 'history' })} />
        )}
        onEndReached={() => void list.loadMore()}
        onEndReachedThreshold={0.4}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={() => void list.refresh(true)}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          list.loading ? (
            <ActivityIndicator style={styles.spinner} color={colors.primary} />
          ) : (
            <Text style={styles.empty}>
              {segment === 'active'
                ? 'No tickets assigned to you right now.'
                : search.trim()
                  ? 'No closed tickets match that search.'
                  : 'No closed tickets yet.'}
            </Text>
          )
        }
        ListFooterComponent={
          list.loadingMore ? <ActivityIndicator style={styles.spinner} color={colors.primary} /> : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  head: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 8 },
  segments: {
    flexDirection: 'row',
    backgroundColor: colors.secondary,
    borderRadius: 8,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segment: { flex: 1, minHeight: 40, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  segmentSelected: { backgroundColor: colors.card },
  segmentText: { fontSize: 14, fontWeight: '600', color: colors.mutedStrong },
  segmentTextSelected: { color: colors.primary },
  search: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.input,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.foreground,
    backgroundColor: colors.card,
  },
  caption: { fontSize: 12, color: colors.mutedForeground },
  offline: { fontSize: 12, color: colors.mutedStrong, fontWeight: '600' },
  error: { fontSize: 13, color: colors.destructive },
  empty: { padding: 24, textAlign: 'center', color: colors.mutedForeground },
  spinner: { padding: 24 },
});
