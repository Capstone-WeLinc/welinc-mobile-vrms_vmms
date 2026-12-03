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
import { PhotoSection } from '../components/PhotoSection';
import { ResolutionSheet } from '../components/ResolutionSheet';
import { useTicket } from '../hooks/useTicket';
import { pendingPhotos, useTicketPhotos } from '../hooks/useTicketPhotos';
import { dueLabel } from '../logic/format';
import { isReadOnlyStatus, phoneMoves, simpleMoveBody, statusLabel } from '../logic/moves';
import { effectiveBlock, waitingLabel } from '../sync/overlay';
import {
  blockedReason,
  canTickSteps,
  serverErrorsByIssue,
  type DraftErrors,
} from '../logic/resolutions';
import { MONO, colors } from '../theme';
import type { TicketDetail, TicketMove } from '../types';

type Props = {
  userId: string;
  ticketId: string;
  offline: boolean;
  /** Opened from History (AC-14): no bottom bar, no ticks. */
  readOnly?: boolean;
  backLabel?: string;
  onBack: () => void;
};

/** The moves the phone can ask for: nothing extra, or the resolutions sheet (AC-8, AC-9). */
const PHONE_NEEDS: readonly (string | null)[] = [null, 'resolutions'];

// VRMS spec 0035, AC-7: the ticket top to bottom, the server's moves in a fixed bottom bar
export function TicketScreen({
  userId,
  ticketId,
  offline,
  readOnly = false,
  backLabel = 'My tickets',
  onBack,
}: Props) {
  const view = useTicket(userId, ticketId, !offline);
  const [confirming, setConfirming] = useState<TicketMove | null>(null);
  const [resolving, setResolving] = useState<TicketMove | null>(null);
  const [sheetErrors, setSheetErrors] = useState<DraftErrors | null>(null);
  const [sheetMessage, setSheetMessage] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const ticket = view.ticket;
  const workStartedAt = ticket && view.hasDetail ? (ticket as TicketDetail).workStartedAt : null;
  const isOffline = offline || view.offline;
  // AC-12: photos load once the full ticket is here; offline, new ones queue (child 0001, AC-2)
  const photos = useTicketPhotos(userId, ticketId, workStartedAt, Boolean(ticket && view.hasDetail), !isOffline);
  const queuedPhotos = pendingPhotos([...view.waiting, ...view.refused], photos.progress);
  const refusedChanges = view.refused.filter((row) => row.kind !== 'ticket.photo');
  const photosAllowed = ticket ? ['ASSIGNED', 'IN_PROGRESS'].includes(ticket.status) : false;
  // Child 0001, AC-2: ticks, moves and photos work offline; they queue and send later
  const tickable = ticket ? canTickSteps(ticket.status, false, readOnly) : false;
  const moves =
    ticket && view.hasDetail && !readOnly && !view.waitingMoveTo && !isReadOnlyStatus(ticket.status)
      ? phoneMoves(ticket as TicketDetail).filter((move) => move.to !== 'CLOSED' && PHONE_NEEDS.includes(move.needs))
      : [];

  const openMove = (move: TicketMove) => {
    if (move.needs === 'resolutions') {
      setSheetErrors(null);
      setSheetMessage(null);
      setResolving(move);
    } else {
      setConfirming(move);
    }
  };
  const due = ticket ? dueLabel(ticket.dueAt) : null;

  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} style={styles.back}>
          <Text style={styles.backText}>‹ {backLabel}</Text>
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
                void Promise.all([view.reload(), photos.reload()]).finally(() => setPulling(false));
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
          {waitingLabel(view.waiting.length) ? (
            <Text style={styles.waiting}>{waitingLabel(view.waiting.length)}</Text>
          ) : null}
          {refusedChanges.map((row) => (
            <View key={row.id} style={styles.refused}>
              <Text style={styles.refusedText}>{row.last_error ?? 'Not applied'}</Text>
              <Pressable accessibilityRole="button" onPress={() => void view.dismiss(row)} hitSlop={8}>
                <Text style={styles.dismiss}>Dismiss</Text>
              </Pressable>
            </View>
          ))}
          {view.notice ? <Text style={styles.notice}>{view.notice}</Text> : null}

          <Text style={styles.section}>Issues</Text>
          {ticket.issues.map((issue, index) => (
            <View key={issue.id} style={styles.block}>
              <Text style={styles.issueTitle}>
                {index + 1}. {issue.description}
              </Text>
              {issue.steps.map((step) => (
                <Pressable
                  key={step.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: Boolean(step.checkedAt), disabled: !tickable }}
                  disabled={!tickable}
                  onPress={() => void view.toggleStep(issue.id, step.id, !step.checkedAt)}
                  style={({ pressed }) => [styles.stepRow, pressed && styles.pressed]}
                >
                  <View style={[styles.box, step.checkedAt && styles.boxChecked, !tickable && styles.boxLocked]}>
                    {step.checkedAt ? <Text style={styles.tick}>✓</Text> : null}
                  </View>
                  <Text style={[styles.step, step.checkedAt && styles.stepDone]}>{step.text}</Text>
                </Pressable>
              ))}
              {issue.resolutionNote ? (
                <Text style={styles.fixed}>What fixed it: {issue.resolutionNote}</Text>
              ) : null}
            </View>
          ))}

          {view.hasDetail ? (
            <PhotoSection
              before={photos.before}
              after={photos.after}
              pending={queuedPhotos}
              canAdd={photos.canAdd && photosAllowed && !readOnly}
              offline={isOffline}
              loadError={photos.loadError}
              onAdd={(source) => void photos.add(source)}
              onRetry={(key) => {
                const row = queuedPhotos.find((p) => p.key === key)?.row;
                if (row) void view.retry(row);
              }}
              onRemove={(key) => {
                const row = queuedPhotos.find((p) => p.key === key)?.row;
                if (row) void view.dismiss(row);
              }}
            />
          ) : null}
          <Text style={styles.section}>Truck and people</Text>
          <View style={styles.block}>
            <Text style={styles.detail}>{ticket.vehicleModel}</Text>
            <Text style={styles.detail}>Driver: {ticket.driverName ?? 'Not recorded'}</Text>
            <Text style={styles.detail}>Garage: {ticket.garageLocation}</Text>
          </View>
        </ScrollView>
      )}

      {view.waitingMoveTo && !readOnly ? (
        <View style={styles.bottomBar}>
          <Text style={styles.waitingBar}>
            {statusLabel(view.waitingMoveTo)}: waiting to send. You can keep working.
          </Text>
        </View>
      ) : null}
      {moves.length > 0 ? (
        <View style={styles.bottomBar}>
          {moves.map((move) => {
            // A photo waiting in the queue counts toward the move's photo rule (child 0001, AC-2)
            const reason = blockedReason(effectiveBlock(move, view.waiting));
            return (
              <View key={move.to} style={styles.moveSlot}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: Boolean(reason) || view.moving }}
                  disabled={Boolean(reason) || view.moving}
                  onPress={() => openMove(move)}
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

      {ticket ? (
        <ResolutionSheet
          visible={resolving !== null}
          title={`${resolving?.label ?? 'Send for verification'} · ${ticket.repairNumber}`}
          issues={ticket.issues}
          busy={view.moving}
          serverErrors={sheetErrors}
          serverMessage={sheetMessage}
          onCancel={() => setResolving(null)}
          onSend={(resolutions) => {
            if (!resolving) return;
            void view
              .move({ ...simpleMoveBody(resolving.to, ticket.updatedAt), resolutions })
              .then((result) => {
                if (result.ok) {
                  setResolving(null);
                  return;
                }
                // AC-9: a refusal stays in the sheet, under the issue it names, with what was typed
                setSheetErrors(serverErrorsByIssue(result.message, ticket.issues));
                setSheetMessage(result.message);
              });
          }}
        />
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
            .then((result) => {
              if (!result.ok) view.setNotice(result.message);
            })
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
  waiting: { fontSize: 12, color: colors.primary, fontWeight: '600' },
  refused: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.destructive,
    backgroundColor: colors.card,
  },
  refusedText: { flex: 1, fontSize: 13, color: colors.destructive },
  dismiss: { fontSize: 14, fontWeight: '600', color: colors.primary },
  waitingBar: { flex: 1, textAlign: 'center', fontSize: 14, color: colors.mutedStrong, paddingVertical: 12 },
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
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingVertical: 4 },
  pressed: { opacity: 0.6 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: { backgroundColor: colors.primary },
  boxLocked: { opacity: 0.5 },
  tick: { color: colors.primaryForeground, fontSize: 14, fontWeight: '700', lineHeight: 16 },
  step: { flex: 1, fontSize: 14, color: colors.foreground },
  stepDone: { color: colors.mutedStrong },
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
