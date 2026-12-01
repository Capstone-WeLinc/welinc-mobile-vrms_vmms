import { Pressable, StyleSheet, Text, View } from 'react-native';

import { dueLabel } from '../logic/format';
import { MONO, colors } from '../theme';
import type { TicketView } from '../types';
import { PlateChip, PriorityBadge, StatusPill } from './Badges';

/** design.md, phone card: a divider row, not a card inside a card. */
export function TicketRow({ ticket, onPress }: { ticket: TicketView; onPress: () => void }) {
  const due = dueLabel(ticket.dueAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${ticket.vehiclePlate}, ${ticket.issueDescription}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.line}>
        <PlateChip plate={ticket.vehiclePlate} />
        <StatusPill status={ticket.status} />
      </View>
      <Text style={styles.issue} numberOfLines={2}>
        {ticket.issueDescription}
      </Text>
      <View style={styles.line}>
        <PriorityBadge priority={ticket.priority} />
        {due ? <Text style={styles.caption}>{due}</Text> : null}
        <Text style={[styles.caption, styles.id]}>{ticket.repairNumber}</Text>
      </View>
      {ticket.pendingCount ? <Text style={styles.waiting}>Waiting to send</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 6,
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.secondary },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  issue: { fontSize: 15, lineHeight: 20, color: colors.foreground },
  caption: { fontSize: 12, color: colors.mutedForeground },
  waiting: { fontSize: 12, fontWeight: '600', color: colors.primary },
  id: { fontFamily: MONO, marginLeft: 'auto' },
});
