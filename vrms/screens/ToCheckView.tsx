import { useFocusEffect } from '@react-navigation/native';
import { ClipboardCheck, ImageIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { approveTransfer, failureParts, fetchRoster } from '../api/decisions';
import { fetchTransferQueue } from '../api/endpoints';
import { useTicketList } from '../hooks/useTicketList';
import { decisionFailure, pickOptional, replacementChoices, type RosterRow } from '../logic/decisions';
import { ago, firstName, initials } from '../logic/format';
import { duePill, hoursText } from '../logic/myTickets';
import { showsTransferQueue } from '../logic/permissions';
import type { RepairsScreenProps } from '../navigation';
import { readTransferQueue } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail, TicketView, TransferQueue, TransferQueueItem } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { Button, Card, Divider, DueTag, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, Q1 (AC-25, AC-29, AC-30): the chief's To check list. Verify rows
// oldest first, then the transfer cards with Reject and Approve. Decisions need a connection.

type Props = { onCount: (count: number) => void; navigation: RepairsScreenProps<'MyTickets'>['navigation'] };
type Deciding = { item: TransferQueueItem; detail: TicketDetail | null };

export function ToCheckView({ onCount, navigation }: Props) {
  const { userId, offline, permissions } = useVrmsSession();
  const signoff = useTicketList(userId, 'signoff');
  const [queue, setQueue] = useState<TransferQueue | null>(null);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const approveSheet = useRef<SheetHandle>(null);
  const rows = [...signoff.tickets].sort((a, b) => (a.statusChangedAt ?? a.updatedAt).localeCompare(b.statusChangedAt ?? b.updatedAt));

  const loadQueue = useCallback(async () => {
    if (!showsTransferQueue(permissions)) return;
    const cached = await readTransferQueue(userId).catch(() => null);
    if (cached) setQueue(cached);
    if (!offline) setQueue(await fetchTransferQueue(userId).catch(() => cached));
  }, [offline, permissions, userId]);

  const canAssign = showsTransferQueue(permissions);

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
    if (kind === 'reject') {
      navigation.navigate('RejectTransferForm', { requestId: item.id, plate: item.vehiclePlate, requesterName: item.requesterName });
      return;
    }
    setDeciding({ item, detail: null });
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
      void loadQueue();
    }
  };

  const transfers = canAssign ? (queue?.items ?? []) : [];
  if (signoff.loading && rows.length === 0 && transfers.length === 0) return <SkeletonRows />;
  if (signoff.error && rows.length === 0 && transfers.length === 0) return <ErrorLine message={signoff.error} onRetry={() => void signoff.refresh()} />;
  if (rows.length === 0 && transfers.length === 0) return <EmptyState icon={ClipboardCheck} title="Nothing to check" body="Your phone tells you when a mechanic sends a job or asks to hand one over." />;

  return (
    <>
      {rows.length > 0 ? (
        <>
          <SectionHead title="Verify" count={signoff.total ?? rows.length} note="Oldest first" />
          <Card style={styles.inset}>
            {rows.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider inset={82} /> : null}
                <VerifyRow ticket={ticket} onPress={() => navigation.navigate('Review', { ticketId: ticket.id })} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {transfers.length > 0 ? (
        <>
          <SectionHead title="Transfer requests" count={waiting} />
          <View style={[styles.inset, { gap: 10 }]}>
            {transfers.map((item) => (
              <Card key={item.id} style={styles.transfer}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Plate plate={item.vehiclePlate} />
                  <Text style={[type.cap, { marginLeft: 'auto' }]}>{ago(item.createdAt)}</Text>
                </View>
                <View style={styles.asker}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initials(item.requesterName)}</Text>
                  </View>
                  <Text style={[type.body, { flex: 1 }]}>
                    <Text style={{ fontWeight: '700' }}>{item.requesterName}</Text> asks to hand it over
                  </Text>
                </View>
                <View style={styles.reason}>
                  <Text style={styles.reasonName}>{item.reason}</Text>
                  {item.note ? <Text style={type.body}>{item.note}</Text> : null}
                </View>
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
        onApprove={async (replacement, name) => {
          if (!deciding) return;
          try {
            await approveTransfer(deciding.item.id, replacement);
            approveSheet.current?.close();
            decided(name ? `${deciding.item.vehiclePlate} handed to ${name}` : `${firstName(deciding.item.requesterName)} is off ${deciding.item.vehiclePlate}`);
          } catch (error) {
            refused(error);
          }
        }}
      />
    </>
  );
}

function VerifyRow({ ticket, onPress }: { ticket: TicketView; onPress: () => void }) {
  const hours = ticket.issues.reduce((sum, issue) => sum + (issue.hoursSpent ?? 0), 0);
  const facts = [
    ticket.mechanics.map((mechanic) => firstName(mechanic.name)).join(', ') || 'No mechanic',
    ticket.statusChangedAt ? ago(ticket.statusChangedAt) : '',
    hours > 0 ? `${hoursText(hours)} work` : '',
  ].filter(Boolean);
  return (
    <Row label={`Check ${ticket.vehiclePlate}, ${ticket.issueDescription}`} onPress={onPress} style={{ alignItems: 'flex-start' }}>
      <View>
        {ticket.afterPhotoThumbUrl ? (
          <Image source={{ uri: ticket.afterPhotoThumbUrl }} style={styles.thumb} />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <ImageIcon size={18} color={ui.faint} />
          </View>
        )}
        {ticket.afterPhotoCount ? <Text style={styles.thumbCount}>{ticket.afterPhotoCount}</Text> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Plate plate={ticket.vehiclePlate} />
        <Text style={styles.line} numberOfLines={1}>
          {ticket.issueDescription}
        </Text>
        <Text style={[type.cap, { marginTop: 2 }]}>
          {facts.join(' · ')}
          {ticket.sendBackCount ? <Text style={styles.again}> · sent again</Text> : null}
        </Text>
      </View>
      <DueTag pill={duePill(ticket)} />
    </Row>
  );
}

function ApproveSheet({
  sheetRef,
  deciding,
  onApprove,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  deciding: Deciding | null;
  onApprove: (replacementMechanicId: string | null, name: string | null) => Promise<void>;
}) {
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const detail = deciding?.detail ?? null;
  const choices = detail && roster ? replacementChoices(roster, detail) : [];
  const optional = detail ? pickOptional(detail) : false;
  const suggestedId = detail?.transferRequest?.suggestedMechanic?.id ?? null;
  const chosen = picked ?? (suggestedId && choices.some((row) => row.mechanicId === suggestedId) ? suggestedId : null);
  const chosenName = choices.find((row) => row.mechanicId === chosen)?.name ?? null;

  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      title={`Who takes over ${deciding?.item.vehiclePlate ?? ''}?`}
      onOpened={() => {
        setPicked(null);
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
    >
      <Text style={type.cap}>
        {firstName(deciding?.item.requesterName ?? '')} comes off this job. {optional ? 'Pick who takes it, or leave it with the others on it.' : 'Pick who takes it.'}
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
          <View style={[styles.radio, chosen === row.mechanicId && { borderColor: ui.navy }]}>{chosen === row.mechanicId ? <View style={styles.radioDot} /> : null}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.pickName}>
              <Text style={[type.body, { fontWeight: '600', flexShrink: 1 }]} numberOfLines={1}>
                {row.name}
              </Text>
              {row.mechanicId === suggestedId ? <Text style={styles.suggested}>Suggested by {firstName(deciding?.item.requesterName ?? '')}</Text> : null}
            </View>
            <Text style={type.cap}>
              {row.total} open · <Text style={{ fontWeight: '600', color: row.occupied ? ui.soonFg : ui.ok }}>{row.occupied ? 'On a job' : 'Free now'}</Text>
            </Text>
          </View>
        </Pressable>
      ))}
      <Button
        label={chosenName ? `Hand to ${chosenName}` : 'Approve'}
        tone="navy"
        disabled={busy || !detail || (!optional && !chosen)}
        onPress={() => {
          setBusy(true);
          void onApprove(chosen, chosenName).finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  inset: { marginHorizontal: 16 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  again: { fontWeight: '600', color: ui.soonFg },
  thumbCount: { position: 'absolute', right: 4, bottom: 4, fontSize: 11, fontWeight: '700', color: '#ffffff', backgroundColor: 'rgba(15,20,69,0.7)', borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' },
  asker: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 11, fontWeight: '700', color: ui.navy },
  reason: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, backgroundColor: ui.softPress, gap: 2 },
  reasonName: { fontSize: 13, fontWeight: '600', color: ui.body },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#c3c9d6', alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: ui.navy },
  pickName: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  thumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: ui.chip },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  transfer: { padding: 16, gap: 10 },
  pick: { minHeight: TOUCH + 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, borderColor: ui.tabLine },
  pickOn: { backgroundColor: ui.soft, borderColor: ui.navy },
  suggested: { fontSize: 12, fontWeight: '600', color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
});
