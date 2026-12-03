import { useFocusEffect } from '@react-navigation/native';
import { ClipboardCheck, ImageIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { approveTransfer, failureParts, fetchRoster, rejectTransfer } from '../api/decisions';
import { cachedPermissions, fetchTransferQueue } from '../api/endpoints';
import { useTicketList } from '../hooks/useTicketList';
import { decisionFailure, pickOptional, replacementChoices, workloadText, type RosterRow } from '../logic/decisions';
import { remarksError } from '../logic/forms';
import { showsTransferQueue } from '../logic/permissions';
import type { RepairsScreenProps } from '../navigation';
import { readTransferQueue } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail, TransferQueue, TransferQueueItem } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { Button, Card, Divider, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, Q1 (AC-25, AC-29, AC-30): the chief's To check list. Verify rows
// oldest first, then the transfer cards with Reject and Approve. Decisions need a connection.

type Props = { onCount: (count: number) => void; navigation: RepairsScreenProps<'MyTickets'>['navigation'] };
type Deciding = { item: TransferQueueItem; detail: TicketDetail | null };

function ago(at: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function ToCheckView({ onCount, navigation }: Props) {
  const { userId, offline } = useVrmsSession();
  const signoff = useTicketList(userId, 'signoff');
  const [queue, setQueue] = useState<TransferQueue | null>(null);
  const [canAssign, setCanAssign] = useState(false);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const approveSheet = useRef<SheetHandle>(null);
  const rejectSheet = useRef<SheetHandle>(null);
  const rows = [...signoff.tickets].sort((a, b) => (a.statusChangedAt ?? a.updatedAt).localeCompare(b.statusChangedAt ?? b.updatedAt));

  const loadQueue = useCallback(async () => {
    const permissions = await cachedPermissions().catch(() => null);
    const allowed = showsTransferQueue(permissions);
    setCanAssign(allowed);
    if (!allowed) return;
    const cached = await readTransferQueue(userId).catch(() => null);
    if (cached) setQueue(cached);
    if (!offline) setQueue(await fetchTransferQueue(userId).catch(() => cached));
  }, [offline, userId]);

  useFocusEffect(
    useCallback(() => {
      void loadQueue();
      void signoff.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadQueue]),
  );

  const waiting = canAssign ? (queue?.waitingCount ?? 0) : 0;
  useEffect(() => {
    onCount((signoff.total ?? rows.length) + waiting);
  }, [onCount, rows.length, signoff.total, waiting]);

  const startDecision = async (item: TransferQueueItem, kind: 'approve' | 'reject') => {
    if (offline) return showToast('Decisions need a connection');
    setDeciding({ item, detail: null });
    if (kind === 'reject') {
      rejectSheet.current?.open();
      return;
    }
    approveSheet.current?.open();
    try {
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${item.repairTicketId}`);
      setDeciding({ item, detail: data });
    } catch (error) {
      approveSheet.current?.close();
      showToast(decisionFailure(failureParts(error).status, null, null).message);
    }
  };

  const decided = (message: string) => {
    haptic.success();
    showToast(message);
    setDeciding(null);
    void loadQueue();
    void signoff.refresh();
  };
  const refused = (error: unknown) => {
    const parts = failureParts(error);
    const outcome = decisionFailure(parts.status, parts.code, parts.message);
    haptic.warning();
    showToast(outcome.message);
    if (outcome.kind === 'refresh') {
      approveSheet.current?.close();
      rejectSheet.current?.close();
      void loadQueue();
    }
  };

  const transfers = canAssign ? (queue?.items ?? []) : [];
  if (signoff.loading && rows.length === 0 && transfers.length === 0) return <SkeletonRows />;
  if (signoff.error && rows.length === 0 && transfers.length === 0) return <ErrorLine message={signoff.error} onRetry={() => void signoff.refresh()} />;
  if (rows.length === 0 && transfers.length === 0) return <EmptyState icon={ClipboardCheck} title="Nothing to check" body="Jobs mechanics send for verification show here." />;

  return (
    <>
      {rows.length > 0 ? (
        <>
          <SectionHead title="Verify" count={signoff.total ?? rows.length} />
          <Card style={styles.inset}>
            {rows.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider inset={16} /> : null}
                <Row label={`Check ${ticket.vehiclePlate}`} onPress={() => navigation.navigate('Review', { ticketId: ticket.id })}>
                  {ticket.afterPhotoThumbUrl ? (
                    <Image source={{ uri: ticket.afterPhotoThumbUrl }} style={styles.thumb} />
                  ) : (
                    <View style={[styles.thumb, styles.thumbEmpty]}>
                      <ImageIcon size={18} color={ui.faint} />
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Plate plate={ticket.vehiclePlate} />
                    <Text style={styles.line} numberOfLines={1}>
                      {ticket.mechanics.map((mechanic) => mechanic.name).join(', ') || 'No mechanic'}
                      {ticket.afterPhotoCount != null ? ` · ${ticket.afterPhotoCount} ${ticket.afterPhotoCount === 1 ? 'photo' : 'photos'}` : ''}
                    </Text>
                  </View>
                  {ticket.statusChangedAt ? <Text style={type.cap}>{ago(ticket.statusChangedAt)}</Text> : null}
                </Row>
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {transfers.length > 0 ? (
        <>
          <SectionHead title="Transfers" count={waiting} />
          <View style={[styles.inset, { gap: 10 }]}>
            {transfers.map((item) => (
              <Card key={item.id} style={styles.transfer}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Plate plate={item.vehiclePlate} />
                  <Text style={[type.cap, { flex: 1 }]}>{ago(item.createdAt)}</Text>
                </View>
                <Text style={type.body}>
                  <Text style={{ fontWeight: '700' }}>{item.requesterName}</Text> asks to hand it over · {item.reason}
                </Text>
                {item.note ? <Text style={styles.note}>“{item.note}”</Text> : null}
                {offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button label="Reject" tone="line" style={{ flex: 1 }} disabled={offline} onPress={() => void startDecision(item, 'reject')} />
                  <Button label="Approve" tone="navy" style={{ flex: 1 }} disabled={offline} onPress={() => void startDecision(item, 'approve')} />
                </View>
              </Card>
            ))}
          </View>
        </>
      ) : null}
      <ApproveSheet
        sheetRef={approveSheet}
        deciding={deciding}
        onApprove={async (replacement) => {
          if (!deciding) return;
          try {
            await approveTransfer(deciding.item.id, replacement);
            approveSheet.current?.close();
            decided('Transfer approved');
          } catch (error) {
            refused(error);
          }
        }}
      />
      <RejectSheet
        sheetRef={rejectSheet}
        plate={deciding?.item.vehiclePlate ?? ''}
        onReject={async (reason) => {
          if (!deciding) return;
          try {
            await rejectTransfer(deciding.item.id, reason);
            rejectSheet.current?.close();
            decided('Transfer turned down');
          } catch (error) {
            refused(error);
          }
        }}
      />
    </>
  );
}

function ApproveSheet({
  sheetRef,
  deciding,
  onApprove,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  deciding: Deciding | null;
  onApprove: (replacementMechanicId: string | null) => Promise<void>;
}) {
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const detail = deciding?.detail ?? null;
  const choices = detail && roster ? replacementChoices(roster, detail) : [];
  const optional = detail ? pickOptional(detail) : false;
  const suggestedId = detail?.transferRequest?.suggestedMechanic?.id ?? null;
  const chosen = picked ?? (suggestedId && choices.some((row) => row.mechanicId === suggestedId) ? suggestedId : null);

  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      title={`Approve the transfer of ${deciding?.item.vehiclePlate ?? ''}`}
      onOpened={() => {
        setPicked(null);
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
    >
      <Text style={type.cap}>
        {deciding?.item.requesterName} comes off it. {optional ? 'Pick who takes over, or leave it with the others on the ticket.' : 'Pick who takes over.'}
      </Text>
      {!detail || !roster ? <SkeletonRows count={3} /> : null}
      {detail && roster && choices.length === 0 ? <Text style={type.body}>No one else can take repairs right now.</Text> : null}
      {choices.map((row) => (
        <Pressable
          key={row.mechanicId}
          onPress={() => setPicked(chosen === row.mechanicId ? null : row.mechanicId)}
          style={[styles.pick, chosen === row.mechanicId && styles.pickOn]}
          accessibilityRole="radio"
          accessibilityState={{ selected: chosen === row.mechanicId }}
        >
          <Text style={[type.body, { fontWeight: '600' }]}>
            {row.name}
            {row.mechanicId === suggestedId ? <Text style={styles.suggested}>  Suggested</Text> : null}
          </Text>
          <Text style={type.cap}>{workloadText(row)}</Text>
        </Pressable>
      ))}
      <Button
        label="Approve"
        tone="navy"
        disabled={busy || !detail || (!optional && !chosen)}
        onPress={() => {
          setBusy(true);
          void onApprove(chosen).finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

function RejectSheet({ sheetRef, plate, onReject }: { sheetRef: React.RefObject<SheetHandle | null>; plate: string; onReject: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = remarksError(reason);
  return (
    <Sheet
      ref={sheetRef}
      title={`Turn down the transfer of ${plate}`}
      onOpened={() => {
        setReason('');
        setTried(false);
      }}
    >
      <Text style={type.cap}>The mechanic keeps the ticket and reads your reason.</Text>
      <TextInput value={reason} onChangeText={(text) => setReason(text.slice(0, 500))} multiline placeholder="Say why" style={styles.input} accessibilityLabel="Reason" />
      {tried && error ? <Text style={styles.error}>{error}</Text> : null}
      <Button
        label="Turn down"
        tone="danger"
        disabled={busy}
        onPress={() => {
          setTried(true);
          if (error) return;
          setBusy(true);
          void onReject(reason).finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  inset: { marginHorizontal: 16 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  thumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: ui.chip },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  transfer: { padding: 14, gap: 10 },
  note: { fontSize: 14, color: ui.body },
  pick: { minHeight: TOUCH + 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: ui.chip, justifyContent: 'center' },
  pickOn: { backgroundColor: ui.navyTint, borderWidth: 2, borderColor: ui.navy },
  suggested: { fontSize: 12, fontWeight: '700', color: ui.navy },
  input: { minHeight: 88, borderRadius: 14, backgroundColor: ui.chip, padding: 12, fontSize: 15, color: ui.ink, textAlignVertical: 'top' },
  error: { fontSize: 14, color: ui.lateFg, fontWeight: '600' },
});
