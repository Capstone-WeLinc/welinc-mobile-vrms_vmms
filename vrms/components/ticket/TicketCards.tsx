import { AlertTriangle, ArrowLeftRight, Camera, Clock, CloudOff, ListChecks, Send, WifiOff, type LucideIcon } from 'lucide-react-native';
import { useRef } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '../../../components/ConfirmSheet';
import { cancelQueuedRow, queueTransferWithdraw } from '../../actions';
import { ago } from '../../logic/format';
import { refusedTitle, staleStepEdits, waitingStepEdits } from '../../logic/refused';
import type { OutboxRow } from '../../sync/replayRules';
import type { TicketDetail } from '../../types';
import { haptic, showQueued, showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { type SheetHandle } from '../../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002: the cards between the ticket's header and its tabs (AC-13, AC-21):
// offline, changes the server refused, and the mechanic's own transfer request.

export function OfflineStrip({ waiting }: { waiting: number }) {
  return (
    <View style={styles.offline}>
      <WifiOff size={ICON.md} color="#ffffff" strokeWidth={ICON.stroke} />
      <Text style={styles.offlineText}>{waiting > 0 ? `Offline. ${waiting} ${waiting === 1 ? 'change sends' : 'changes send'} when you’re back.` : 'Offline. Changes send when you’re back.'}</Text>
    </View>
  );
}

const ICONS: Record<string, LucideIcon> = {
  'ticket.photo': Camera,
  'photo.move': Camera,
  'photo.remove': Camera,
  'ticket.status': Send,
  'transfer.request': ArrowLeftRight,
  'transfer.withdraw': ArrowLeftRight,
  'time.start': Clock,
  'time.pause': Clock,
};

export function NotAppliedCard({ ticket, rows, onRetry, onDismiss }: { ticket: TicketDetail; rows: OutboxRow[]; onRetry: (row: OutboxRow) => void; onDismiss: (row: OutboxRow) => void }) {
  return (
    <View style={styles.refused}>
      <View style={styles.refusedHead}>
        <AlertTriangle size={ICON.md} color={ui.lateFg} strokeWidth={ICON.stroke} />
        <Text style={styles.refusedTitle}>
          {rows.length} {rows.length === 1 ? 'change' : 'changes'} not applied
        </Text>
      </View>
      {rows.map((row) => {
        const Icon = ICONS[row.kind] ?? ListChecks;
        const photo = row.kind === 'ticket.photo';
        return (
          <View key={row.id} style={styles.refusedRow}>
            {photo && row.file_path ? (
              <Image source={{ uri: row.file_path }} style={styles.refusedIcon} />
            ) : (
              <View style={styles.refusedIcon}>
                <Icon size={ICON.md} color={ui.body} strokeWidth={ICON.stroke} />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.refusedName}>{refusedTitle(row, ticket)}</Text>
              <Text style={type.cap}>{row.last_error ?? 'Not applied'}</Text>
              <View style={styles.refusedLinks}>
                {photo ? <Link label="Retry" onPress={() => onRetry(row)} /> : null}
                <Link label={photo ? 'Remove' : 'Dismiss'} onPress={() => onDismiss(row)} />
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** AC-22: an issue's step edits still on the phone, or refused because the steps changed first. */
export function StepsBanner({
  issueId,
  waiting,
  refused,
  offline,
  onEditAgain,
  onDismiss,
}: {
  issueId: string;
  waiting: OutboxRow[];
  refused: OutboxRow[];
  offline: boolean;
  /** Absent when the steps can't be edited now. */
  onEditAgain?: () => void;
  onDismiss: (rows: OutboxRow[]) => void;
}) {
  const stale = staleStepEdits(refused, issueId);
  if (stale.length > 0) {
    return (
      <View style={[styles.banner, styles.bannerWarn]} accessibilityRole="alert">
        <AlertTriangle size={ICON.md} color={ui.soonFg} strokeWidth={ICON.stroke} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.bannerTitle, { color: '#5c3800' }]}>Your step changes weren’t applied</Text>
          <Text style={[styles.bannerText, { color: '#5c3800' }]}>Someone changed these steps before yours were sent. These are the latest.</Text>
          <View style={styles.refusedLinks}>
            {onEditAgain ? (
              <Link
                label="Edit steps again"
                onPress={() => {
                  onDismiss(stale);
                  onEditAgain();
                }}
              />
            ) : null}
            <Link label="OK" onPress={() => onDismiss(stale)} />
          </View>
        </View>
      </View>
    );
  }
  const queued = waitingStepEdits(waiting, issueId)[0];
  // Online it is sent in a moment: the banner is for a change that really waits
  if (!queued || (!offline && queued.attempts === 0)) return null;
  return (
    <View style={[styles.banner, { backgroundColor: ui.page }]}>
      <CloudOff size={ICON.md} color={ui.inkSoft} strokeWidth={ICON.stroke} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.bannerTitle}>Step changes waiting to send</Text>
        <Text style={styles.bannerText}>Saved on this phone. They send when you’re back.</Text>
      </View>
    </View>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={{ left: 12, right: 12 }} style={styles.linkTap} accessibilityRole="button">
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

/** AC-21: your own request, waiting for the chief or still on this phone. */
export function TransferCard({ ticket, userId, waiting, offline }: { ticket: TicketDetail; userId: string; waiting: OutboxRow[]; offline: boolean }) {
  const confirm = useRef<SheetHandle>(null);
  const queued = waiting.find((row) => row.kind === 'transfer.request');
  const withdrawing = waiting.some((row) => row.kind === 'transfer.withdraw');
  const request = ticket.transferRequest;
  const mine = request && request.status === 'PENDING' && request.requestedByUserId === userId ? request : null;
  if (withdrawing || (!queued && !mine)) return null;

  const withdraw = async () => {
    confirm.current?.close();
    if (queued) {
      const cancelled = await cancelQueuedRow(queued.id);
      if (cancelled) {
        haptic.success();
        showToast('Request cancelled');
      } else {
        haptic.warning();
        showToast('It’s sending now', { kind: 'err', description: 'Try again in a moment' });
      }
      return;
    }
    if (!mine) return;
    await queueTransferWithdraw(userId, ticket.id, mine.id);
    haptic.success();
    if (offline) showQueued('Withdraw saved on this phone');
    else showToast('Request withdrawn', { description: `You keep ${ticket.vehiclePlate}` });
  };

  return (
    <Card style={styles.transfer}>
      <View style={styles.transferHead}>
        <View style={styles.transferIcon}>
          <ArrowLeftRight size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.transferTitle}>{queued ? 'Transfer request waiting to send' : `Transfer asked · ${ago(mine!.createdAt)}`}</Text>
          <Text style={type.row}>
            {queued ? 'Saved on this phone. It sends when you’re back.' : `${mine!.reason.name}${mine!.suggestedMechanic ? ` · you suggested ${mine!.suggestedMechanic.name}` : ''}`}
          </Text>
        </View>
      </View>
      {mine?.note && !queued ? (
        <Text style={type.row} numberOfLines={2}>
          “{mine.note}”
        </Text>
      ) : null}
      {!queued ? <Text style={type.cap}>Waiting for the chief. You stay on it until then.</Text> : null}
      {queued || mine?.canWithdraw !== false ? <Button label={queued ? 'Cancel request' : 'Withdraw request'} tone="line" style={{ minHeight: TOUCH }} onPress={() => confirm.current?.open()} /> : null}
      <ConfirmSheet
        ref={confirm}
        icon={ArrowLeftRight}
        title={queued ? 'Cancel your request?' : 'Withdraw your request?'}
        body={`You keep ${ticket.vehiclePlate}. The chief won’t see the request.`}
        confirmLabel={queued ? 'Cancel request' : 'Withdraw request'}
        onConfirm={() => void withdraw()}
        onCancel={() => confirm.current?.close()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginHorizontal: 12, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12 },
  bannerWarn: { backgroundColor: '#fff8e1', borderWidth: 1, borderColor: '#f5dc8a' },
  bannerTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.body },
  bannerText: { fontSize: 14, lineHeight: 20, color: ui.body },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: ui.navyDeep },
  offlineText: { flex: 1, minWidth: 0, color: '#ffffff', fontSize: 14, fontWeight: '500' },
  refused: { borderRadius: 16, borderWidth: 1, borderColor: '#f1c4bf', backgroundColor: ui.card, overflow: 'hidden' },
  refusedHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: '#fef3f2' },
  refusedTitle: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '600', color: '#7a1a12' },
  refusedRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#f6dcd9' },
  refusedIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  refusedName: { fontSize: 15, fontWeight: '600', color: ui.ink },
  refusedLinks: { flexDirection: 'row', gap: 20 },
  linkTap: { minHeight: TOUCH, justifyContent: 'center' },
  link: { color: ui.navy, fontWeight: '600', fontSize: 14 },
  transfer: { padding: 14, gap: 10 },
  transferHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  transferIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  transferTitle: { fontSize: 15, fontWeight: '600', color: ui.ink },
});
