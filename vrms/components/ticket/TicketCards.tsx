import { AlertTriangle, ArrowLeftRight, Camera, ListChecks, Send, WifiOff, type LucideIcon } from 'lucide-react-native';
import { useRef } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { cancelQueuedRow, queueTransferWithdraw } from '../../actions';
import { ago } from '../../logic/format';
import { refusedTitle } from '../../logic/refused';
import type { OutboxRow } from '../../sync/replayRules';
import type { TicketDetail } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002: the cards between the ticket's header and its tabs (AC-13, AC-21):
// offline, changes the server refused, and the mechanic's own transfer request.

export function OfflineStrip({ waiting }: { waiting: number }) {
  return (
    <View style={styles.offline}>
      <WifiOff size={17} color="#ffffff" strokeWidth={2} />
      <Text style={styles.offlineText}>{waiting > 0 ? `Offline. ${waiting} ${waiting === 1 ? 'change sends' : 'changes send'} when you’re back.` : 'Offline. Changes send when you’re back.'}</Text>
    </View>
  );
}

const ICONS: Record<string, LucideIcon> = { 'ticket.photo': Camera, 'photo.move': Camera, 'photo.remove': Camera, 'ticket.status': Send, 'transfer.request': ArrowLeftRight, 'transfer.withdraw': ArrowLeftRight };

export function NotAppliedCard({ ticket, rows, onRetry, onDismiss }: { ticket: TicketDetail; rows: OutboxRow[]; onRetry: (row: OutboxRow) => void; onDismiss: (row: OutboxRow) => void }) {
  return (
    <View style={styles.refused}>
      <View style={styles.refusedHead}>
        <AlertTriangle size={18} color={ui.lateFg} strokeWidth={2.2} />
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
                <Icon size={18} color={ui.body} strokeWidth={2} />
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

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.linkTap} accessibilityRole="button">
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
      showToast(cancelled ? 'Request cancelled' : 'It’s sending now. Try again in a moment.');
      return;
    }
    if (!mine) return;
    await queueTransferWithdraw(userId, ticket.id, mine.id);
    haptic.success();
    showToast(offline ? 'Saved. It sends when you’re back.' : `Request withdrawn. You keep ${ticket.vehiclePlate}.`);
  };

  return (
    <Card style={styles.transfer}>
      <View style={styles.transferHead}>
        <View style={styles.transferIcon}>
          <ArrowLeftRight size={18} color={ui.navy} strokeWidth={2.2} />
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
      <Sheet ref={confirm} title={queued ? 'Cancel your request?' : 'Withdraw your request?'}>
        <Text style={type.row}>You keep {ticket.vehiclePlate}. The chief won’t see the request.</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Keep it" tone="line" style={{ width: 112 }} onPress={() => confirm.current?.close()} />
          <Button label={queued ? 'Cancel request' : 'Withdraw'} style={{ flex: 1 }} onPress={() => void withdraw()} />
        </View>
      </Sheet>
    </Card>
  );
}

const styles = StyleSheet.create({
  offline: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: ui.navyDeep },
  offlineText: { flex: 1, color: '#ffffff', fontSize: 14, fontWeight: '500' },
  refused: { borderRadius: 16, borderWidth: 1, borderColor: '#f1c4bf', backgroundColor: ui.card, overflow: 'hidden' },
  refusedHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: '#fef3f2' },
  refusedTitle: { fontSize: 15, fontWeight: '600', color: '#7a1a12' },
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
