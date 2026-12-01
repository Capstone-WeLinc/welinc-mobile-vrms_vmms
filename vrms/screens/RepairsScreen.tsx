import { useNetInfo } from '@react-native-community/netinfo';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { TicketRow } from '../components/TicketRow';
import { useMyTickets } from '../hooks/useMyTickets';
import { updatedLabel } from '../logic/cacheRules';
import { colors } from '../theme';
import { TicketScreen } from './TicketScreen';

type Props = {
  userId: string;
  /** A ticket to open straight away (a notification tap, AC-16). */
  initialTicketId?: string | null;
  onLoadingChange?: (loading: boolean) => void;
};

// VRMS spec 0035, AC-5 and AC-6: the Repairs tab opens on My tickets
export function RepairsScreen({ userId, initialTicketId = null, onLoadingChange }: Props) {
  const list = useMyTickets(userId);
  const [openId, setOpenId] = useState<string | null>(initialTicketId);
  const net = useNetInfo();
  const offline = list.offline || net.isConnected === false;
  const updated = updatedLabel(list.fetchedAt);

  useEffect(() => {
    onLoadingChange?.(list.loading);
  }, [list.loading, onLoadingChange]);

  if (openId) {
    return (
      <TicketScreen
        userId={userId}
        ticketId={openId}
        offline={offline}
        onBack={() => {
          setOpenId(null);
          void list.refresh();
        }}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.head}>
        <Text style={styles.title}>My tickets</Text>
        {updated ? <Text style={styles.caption}>{updated}</Text> : null}
        {offline ? <Text style={styles.offline}>Offline, showing your last copy</Text> : null}
        {list.error ? <Text style={styles.error}>{list.error}</Text> : null}
      </View>
      <FlatList
        data={list.tickets}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <TicketRow ticket={item} onPress={() => setOpenId(item.id)} />}
        onEndReached={() => void list.loadMore()}
        onEndReachedThreshold={0.4}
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
            <Text style={styles.empty}>No tickets assigned to you right now.</Text>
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
  head: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 2 },
  title: { fontSize: 20, fontWeight: '700', color: colors.foreground },
  caption: { fontSize: 12, color: colors.mutedForeground },
  offline: { fontSize: 12, color: colors.mutedStrong, fontWeight: '600' },
  error: { fontSize: 13, color: colors.destructive },
  empty: { padding: 24, textAlign: 'center', color: colors.mutedForeground },
  spinner: { padding: 24 },
});
