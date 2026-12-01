import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { PlateChip, PriorityBadge, StatusPill } from '../components/Badges';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { useTicket } from '../hooks/useTicket';
import { dueLabel } from '../logic/format';
import { isReadOnlyStatus, phoneMoves, simpleMoveBody } from '../logic/moves';
import { MONO, colors } from '../theme';
import type { TicketDetail, TicketMove } from '../types';

type Props = {
  userId: string;
  ticketId: string;
  offline: boolean;
  onBack: () => void;
};

// VRMS spec 0035, AC-7: the ticket top to bottom, the server's moves in a fixed bottom bar
export function TicketScreen({ userId, ticketId, offline, onBack }: Props) {
  const view = useTicket(userId, ticketId);
  const [confirming, setConfirming] = useState<TicketMove | null>(null);
  const [pulling, setPulling] = useState(false);
  const ticket = view.ticket;
  const isOffline = offline || view.offline;

  const moves =
    ticket && view.hasDetail && !isReadOnlyStatus(ticket.status)
      ? phoneMoves(ticket as TicketDetail).filter((move) => move.needs === null)
      : [];
  const due = ticket ? dueLabel(ticket.dueAt) : null;

  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} style={styles.back}>
          <Text style={styles.backText}>‹ My tickets</Text>
        </Pressable>
      </View>

      {!ticket ? (
        view.loading ? (
          <ActivityIndicator style={styles.spinner} color={colors.primary} />
        ) : (
          <Text style={styles.empty}>{view.error ?? "You're offline and this ticket isn't saved yet."}</Text>
        )
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={() => {
                setPulling(true);
                void view.reload().finally(() => setPulling(false));
              }}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
        >
          <Text style={styles.number}>{ticket.repairNumber}</Text>
          <View style={styles.line}>
            <PlateChip plate={ticket.vehiclePlate} />
            <StatusPill status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
          </View>
          {due ? <Text style={styles.caption}>{due}</Text> : null}
          {isOffline ? <Text style={styles.offline}>Offline, showing your last copy</Text> : null}
          {view.notice ? <Text style={styles.notice}>{view.notice}</Text> : null}

          <Text style={styles.section}>Issues</Text>
          {ticket.issues.map((issue, index) => (
            <View key={issue.id} style={styles.block}>
              <Text style={styles.issueTitle}>
                {index + 1}. {issue.description}
              </Text>
              {issue.steps.map((step) => (
                <Text key={step.id} style={styles.step}>
                  {step.checkedAt ? '☑' : '☐'} {step.text}
                </Text>
              ))}
              {issue.resolutionNote ? (
                <Text style={styles.fixed}>What fixed it: {issue.resolutionNote}</Text>
              ) : null}
            </View>
          ))}

          <Text style={styles.section}>Truck and people</Text>
          <View style={styles.block}>
            <Text style={styles.detail}>{ticket.vehicleModel}</Text>
            <Text style={styles.detail}>Driver: {ticket.driverName ?? 'Not recorded'}</Text>
            <Text style={styles.detail}>Garage: {ticket.garageLocation}</Text>
          </View>
        </ScrollView>
      )}

      {moves.length > 0 ? (
        <View style={styles.bottomBar}>
          {moves.map((move) => {
            const reason = isOffline ? "You're offline." : move.blockedBy;
            return (
              <View key={move.to} style={styles.moveSlot}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: Boolean(reason) || view.moving }}
                  disabled={Boolean(reason) || view.moving}
                  onPress={() => setConfirming(move)}
                  style={[styles.moveButton, (reason || view.moving) && styles.disabled]}
                >
                  <Text style={styles.moveText}>{move.label}</Text>
                </Pressable>
                {reason ? <Text style={styles.reason}>{reason}</Text> : null}
              </View>
            );
          })}
        </View>
      ) : null}

      <ConfirmSheet
        visible={confirming !== null}
        title={`${confirming?.label ?? ''}?`}
        message={`${ticket?.repairNumber ?? ''} · ${ticket?.vehiclePlate ?? ''}`}
        confirmLabel={confirming?.label ?? 'Confirm'}
        busy={view.moving}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (!confirming || !ticket) return;
          void view
            .move(simpleMoveBody(confirming.to, ticket.updatedAt))
            .finally(() => setConfirming(null));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  topBar: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.card },
  back: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  backText: { fontSize: 15, color: colors.primary, fontWeight: '600' },
  content: { padding: 16, gap: 8, paddingBottom: 32 },
  number: { fontFamily: MONO, fontSize: 13, color: colors.mutedForeground },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  caption: { fontSize: 12, color: colors.mutedForeground },
  offline: { fontSize: 12, color: colors.mutedStrong, fontWeight: '600' },
  notice: { fontSize: 14, color: colors.destructive },
  section: { marginTop: 12, fontSize: 13, fontWeight: '700', color: colors.mutedStrong },
  block: {
    backgroundColor: colors.card,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 4,
  },
  issueTitle: { fontSize: 15, fontWeight: '600', color: colors.foreground },
  step: { fontSize: 14, color: colors.foreground, paddingVertical: 2 },
  fixed: { fontSize: 14, color: colors.mutedStrong, marginTop: 4 },
  detail: { fontSize: 14, color: colors.foreground },
  empty: { padding: 24, textAlign: 'center', color: colors.mutedForeground },
  spinner: { padding: 24 },
  bottomBar: {
    flexDirection: 'row',
    gap: 12,
    padding: 12,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  moveSlot: { flex: 1, gap: 4 },
  moveButton: {
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveText: { color: colors.primaryForeground, fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  reason: { fontSize: 12, color: colors.mutedForeground, textAlign: 'center' },
});
