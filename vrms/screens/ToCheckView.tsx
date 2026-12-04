import { useFocusEffect } from '@react-navigation/native';
import { ClipboardCheck, ImageIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { failureParts } from '../api/decisions';
import { ApproveSheet, AskerBlock, decisionRefused, sendApproval, type Deciding } from '../components/TransferDecision';
import { fetchTransferQueue } from '../api/endpoints';
import { useTicketList } from '../hooks/useTicketList';
import { FreshnessCaption } from '../components/FreshnessCaption';
import { decisionFailure, withoutDecided } from '../logic/decisions';
import { ago, firstName } from '../logic/format';
import { duePill, hoursText } from '../logic/myTickets';
import { keepSignedLink } from '../logic/photos';
import { showsTransferQueue } from '../logic/permissions';
import type { RepairsScreenProps } from '../navigation';
import { dropTransferRequest, readTransferQueue } from '../repositories/ticketCache';
import { decidedTransfer, onTransferDecided } from '../events';
import { useVrmsSession } from '../session';
import type { TicketDetail, TicketView, TransferQueue, TransferQueueItem } from '../types';
import { showNeedsConnection, showToast } from '../ui/feedback';
import { Button, Card, Divider, DueTag, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { type SheetHandle } from '../ui/Sheet';
import { type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, Q1 (AC-25, AC-29, AC-30): the chief's To check list. Verify rows
// oldest first, then the transfer cards with Reject and Approve. Decisions need a connection.

type Props = { onCount: (count: number) => void; navigation: RepairsScreenProps<'MyTickets'>['navigation'] };

export function ToCheckView({ onCount, navigation }: Props) {
  const { userId, offline, permissions } = useVrmsSession();
  const signoff = useTicketList(userId, 'signoff');
  const [queue, setQueue] = useState<TransferQueue | null>(null);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const approveSheet = useRef<SheetHandle>(null);
  const rows = [...signoff.tickets].sort((a, b) => (a.statusChangedAt ?? a.updatedAt).localeCompare(b.statusChangedAt ?? b.updatedAt));

  const loadQueue = useCallback(async () => {
    if (!showsTransferQueue(permissions)) return;
    const isDecided = (id: string) => decidedTransfer(id) !== null;
    const cached = await readTransferQueue(userId).catch(() => null);
    if (cached) setQueue(withoutDecided(cached, isDecided));
    if (offline) return;
    const fresh = await fetchTransferQueue(userId).catch(() => null);
    if (fresh) setQueue(withoutDecided(fresh, isDecided));
  }, [offline, permissions, userId]);

  // A decision here, on the ticket or on the Decline form takes the card away at once, then the
  // server's queue is read again
  useEffect(
    () =>
      onTransferDecided((outcome) => {
        setQueue((current) => (current ? withoutDecided(current, (id) => id === outcome.requestId) : current));
        void dropTransferRequest(userId, outcome.requestId).catch(() => undefined);
        void loadQueue();
      }),
    [loadQueue, userId],
  );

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
    if (offline) return showNeedsConnection();
    if (kind === 'reject') {
      navigation.navigate('RejectTransferForm', { requestId: item.id, plate: item.vehiclePlate, requesterName: item.requesterName, ticketId: item.repairTicketId });
      return;
    }
    const base = { requestId: item.id, ticketId: item.repairTicketId, plate: item.vehiclePlate, requesterName: item.requesterName };
    setDeciding({ ...base, detail: null });
    approveSheet.current?.open();
    try {
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${item.repairTicketId}`);
      setDeciding({ ...base, detail: data });
    } catch (error) {
      approveSheet.current?.close();
      showToast(decisionFailure(failureParts(error).status, null, null).message, { kind: 'err' });
    }
  };


  const transfers = canAssign ? (queue?.items ?? []) : [];
  if (signoff.loading && rows.length === 0 && transfers.length === 0) return <SkeletonRows />;
  if (signoff.error && rows.length === 0 && transfers.length === 0) return <ErrorLine message={signoff.error} onRetry={() => void signoff.refresh()} />;
  if (rows.length === 0 && transfers.length === 0) return <EmptyState icon={ClipboardCheck} title="Nothing to check" body="Your phone tells you when a mechanic sends a job or asks to hand one over." />;

  return (
    <>
      <FreshnessCaption fetchedAt={signoff.fetchedAt} failed={Boolean(signoff.error)} offline={offline || signoff.offline} onRetry={() => void signoff.refresh()} />
      {rows.length > 0 ? (
        <>
          <SectionHead title="Verify" count={signoff.total ?? rows.length} />
          <Card style={styles.inset}>
            {rows.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider inset={82} /> : null}
                <VerifyRow ticket={ticket} readAt={signoff.fetchedAt ? Date.parse(signoff.fetchedAt) : NaN} onPress={() => navigation.navigate('Review', { ticketId: ticket.id })} />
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
                <AskerBlock requesterName={item.requesterName} reason={item.reason} note={item.note} />
                {offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button label="Decline" tone="line" style={{ flex: 1 }} disabled={offline} onPress={() => void startDecision(item, 'reject')} />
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
            await sendApproval(deciding, replacement, name);
            approveSheet.current?.close();
            setDeciding(null);
            void signoff.refresh();
          } catch (error) {
            if (decisionRefused(error)) {
              // Someone else decided first: the card goes, and the queue is read again
              const gone = deciding.requestId;
              approveSheet.current?.close();
              setQueue((current) => (current ? withoutDecided(current, (id) => id === gone) : current));
              void loadQueue();
            }
          }
        }}
      />
    </>
  );
}

function VerifyRow({ ticket, readAt, onPress }: { ticket: TicketView; readAt: number; onPress: () => void }) {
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
          <SignedThumb uri={ticket.afterPhotoThumbUrl} readAt={readAt} />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <ImageIcon size={18} color={ui.faint} />
          </View>
        )}
        {ticket.afterPhotoCount ? <Text style={styles.thumbCount}>{ticket.afterPhotoCount}</Text> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        {/* The due pill shares the plate's line, so the facts below keep the row's full width (R5) */}
        <View style={styles.top}>
          <Plate plate={ticket.vehiclePlate} />
          <DueTag pill={duePill(ticket)} />
        </View>
        <Text style={styles.line} numberOfLines={1}>
          {ticket.issueDescription}
        </Text>
        <Text style={[type.cap, { marginTop: 2 }]} numberOfLines={1}>
          {facts.join(' · ')}
          {ticket.sendBackCount ? <Text style={styles.again}> · sent again</Text> : null}
        </Text>
      </View>
    </Row>
  );
}

/**
 * Keeps the photo it shows across list reads while its signed link is still valid (R4). `readAt`
 * is when the list was read, which is when a new link arrives.
 */
function SignedThumb({ uri, readAt }: { uri: string; readAt: number }) {
  const [shown, setShown] = useState(uri);
  const [given, setGiven] = useState(uri);
  if (given !== uri) {
    setGiven(uri);
    setShown(keepSignedLink(shown, uri, readAt));
  }
  return <Image source={{ uri: shown }} style={styles.thumb} onError={() => setShown(uri)} />;
}

const styles = StyleSheet.create({
  inset: { marginHorizontal: 16 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  again: { fontWeight: '600', color: ui.soonFg },
  thumbCount: { position: 'absolute', right: 4, bottom: 4, fontSize: 11, fontWeight: '700', color: '#ffffff', backgroundColor: 'rgba(15,20,69,0.7)', borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' },
  thumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: ui.chip },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  transfer: { padding: 16, gap: 10 },
});
