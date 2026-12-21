import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeftRight, ChevronRight, CirclePause, ClipboardCheck, ImageIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { issueText } from '../logic/issueText';
import { vrmsApi } from '../api/client';
import { failureParts } from '../api/decisions';
import { DecideSheet, decisionRefused, sendApproval, type Deciding } from '../components/TransferDecision';
import { fetchTransferQueue } from '../api/endpoints';
import { fetchHoldsToDecide } from '../api/holds';
import { HoldDecideSheet, readDeciding, type HoldDeciding } from '../components/HoldDecision';
import { holdIsLate, lateLabel, toCheckRowText, type HoldToDecideItem } from '../logic/hold';
import type { useCheckedByYou } from '../hooks/useCheckedByYou';
import { useTicketList } from '../hooks/useTicketList';
import { CheckedRows } from '../components/CheckedRows';
import { FreshnessCaption } from '../components/FreshnessCaption';
import { decisionFailure, withoutDecided } from '../logic/decisions';
import { ago, firstName } from '../logic/format';
import type { GarageRef } from '../logic/garagePick';
import { duePill, hoursText } from '../logic/myTickets';
import { keepSignedLink } from '../logic/photos';
import { hasKey, showsTransferQueue } from '../logic/permissions';
import type { RepairsScreenProps } from '../navigation';
import { dropTransferRequest, readTransferQueue } from '../repositories/ticketCache';
import { decidedTransfer, onTransferDecided } from '../events';
import { useVrmsSession } from '../session';
import type { TicketDetail, TicketView, TransferQueue, TransferQueueItem } from '../types';
import { showNeedsConnection, showToast } from '../ui/feedback';
import { Card, Divider, DueTag, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { type SheetHandle } from '../ui/Sheet';
import { ICON, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, Q1 (AC-25, AC-29, AC-30): the chief's To check list. Verify rows
// oldest first, then the transfer requests as rows like Verify's (D3 X2): a tap opens the one
// decide sheet. Decisions need a connection.

type Props = {
  onCount: (count: number) => void;
  navigation: RepairsScreenProps<'MyTickets'>['navigation'];
  checked: ReturnType<typeof useCheckedByYou>;
  /** Opens the whole Checked by you list. */
  onAllChecked: () => void;
  /** Goes up on a pull to refresh or a push. */
  pulled: number;
  /** Spec 0046: the garage picked on this tab; null is all. */
  garage: GarageRef | null;
  /** Gets this list's "next page" loader, for the screen's scroll. */
  loadMoreRef?: MutableRefObject<(() => void) | null>;
};

const CHECKED_SHOWN = 3;

export function ToCheckView({ onCount, navigation, checked, onAllChecked, pulled, garage, loadMoreRef }: Props) {
  const { userId, offline, permissions } = useVrmsSession();
  const signoff = useTicketList(userId, 'signoff', '', true, garage);
  const { loadMore } = signoff;
  useEffect(() => {
    if (!loadMoreRef) return undefined;
    loadMoreRef.current = loadMore;
    return () => {
      loadMoreRef.current = null;
    };
  }, [loadMore, loadMoreRef]);
  const [queue, setQueue] = useState<TransferQueue | null>(null);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const decideSheet = useRef<SheetHandle>(null);
  // Spec 0049, AC-23: undecided holds, open or ended, for whoever may confirm them
  const canDecideHolds = hasKey(permissions, 'ticket.hold.approve');
  const [holds, setHolds] = useState<HoldToDecideItem[]>([]);
  const [holdDeciding, setHoldDeciding] = useState<HoldDeciding | null>(null);
  const holdSheet = useRef<SheetHandle>(null);
  const garageId = garage?.id ?? null;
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

  // Decisions need a connection, so the list is read only online
  const loadHolds = useCallback(async () => {
    if (!canDecideHolds || offline) return;
    const fresh = await fetchHoldsToDecide(garageId).catch(() => null);
    if (fresh) setHolds(fresh);
  }, [canDecideHolds, garageId, offline]);

  const startHoldDecision = async (item: HoldToDecideItem) => {
    if (offline) return showNeedsConnection();
    setHoldDeciding({ item, detail: null });
    holdSheet.current?.open();
    try {
      const detail = await readDeciding(item);
      setHoldDeciding({ item, detail });
    } catch (error) {
      holdSheet.current?.close();
      showToast(decisionFailure(failureParts(error).status, null, null).message, { kind: 'err' });
    }
  };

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
      void loadHolds();
      void signoff.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadQueue, loadHolds]),
  );

  const refreshChecked = checked.refresh;
  useFocusEffect(
    useCallback(() => {
      void refreshChecked();
    }, [refreshChecked]),
  );

  useEffect(() => {
    if (pulled === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cache read and the server answer arrive later
    void loadQueue();
    void loadHolds();
    void signoff.refresh();
    void refreshChecked();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulled]);

  const waiting = canAssign ? (queue?.waitingCount ?? 0) : 0;
  const holdCount = canDecideHolds ? holds.length : 0;
  useEffect(() => {
    onCount((signoff.total ?? rows.length) + waiting + holdCount);
  }, [onCount, rows.length, signoff.total, waiting, holdCount]);

  const startDecision = async (item: TransferQueueItem) => {
    if (offline) return showNeedsConnection();
    const base = { requestId: item.id, ticketId: item.repairTicketId, plate: item.vehiclePlate, requesterName: item.requesterName, reason: item.reason, note: item.note, createdAt: item.createdAt };
    setDeciding({ ...base, detail: null });
    decideSheet.current?.open();
    try {
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${item.repairTicketId}`);
      setDeciding({ ...base, detail: data });
    } catch (error) {
      decideSheet.current?.close();
      showToast(decisionFailure(failureParts(error).status, null, null).message, { kind: 'err' });
    }
  };

  const transfers = canAssign ? (queue?.items ?? []) : [];
  const holdRows = canDecideHolds ? holds : [];
  const nothing = rows.length === 0 && transfers.length === 0 && holdRows.length === 0;
  if (signoff.loading && nothing) return <SkeletonRows />;
  if (signoff.error && nothing) return <ErrorLine message={signoff.error} onRetry={() => void signoff.refresh()} />;

  return (
    <>
      <FreshnessCaption fetchedAt={signoff.fetchedAt} failed={Boolean(signoff.error)} offline={offline || signoff.offline} onRetry={() => void signoff.refresh()} />
      {nothing ? (
        <EmptyState icon={ClipboardCheck} title="Nothing to check" body="Your phone tells you when a mechanic sends a job, asks to hand one over or puts one on hold." />
      ) : null}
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
          <Card style={styles.inset}>
            {transfers.map((item, index) => (
              <View key={item.id}>
                {index > 0 ? <Divider inset={82} /> : null}
                <TransferRow item={item} onPress={() => void startDecision(item)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {holdRows.length > 0 ? (
        <>
          <SectionHead title="Holds to confirm" count={holdRows.length} />
          <Card style={styles.inset}>
            {holdRows.map((item, index) => (
              <View key={item.holdId ?? item.ticketId}>
                {index > 0 ? <Divider inset={82} /> : null}
                <HoldRow item={item} onPress={() => void startHoldDecision(item)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {checked.rows.length > 0 ? (
        <>
          <SectionHead title="Checked by you" count={checked.total} action={checked.total > CHECKED_SHOWN ? { label: 'All', hint: 'All jobs checked by you', onPress: onAllChecked } : undefined} />
          <CheckedRows rows={checked.rows.slice(0, CHECKED_SHOWN)} open={(row) => navigation.navigate('Ticket', { ticketId: row.id, from: 'Repairs' })} />
        </>
      ) : null}
      <HoldDecideSheet
        sheetRef={holdSheet}
        deciding={holdDeciding}
        offline={offline}
        onDecided={() => {
          const gone = holdDeciding?.item;
          holdSheet.current?.close();
          setHoldDeciding(null);
          if (gone) setHolds((current) => current.filter((one) => one !== gone));
          void loadHolds();
        }}
        onReject={(ticketId, holdId, plate) => {
          holdSheet.current?.close();
          navigation.navigate('RejectHoldForm', { ticketId, holdId, plate });
        }}
        onOpenTicket={(ticketId) => {
          holdSheet.current?.close();
          navigation.navigate('Ticket', { ticketId, from: 'Repairs' });
        }}
      />
      <DecideSheet
        sheetRef={decideSheet}
        deciding={deciding}
        offline={offline}
        onOpenTicket={(request) => {
          decideSheet.current?.close();
          navigation.navigate('Ticket', { ticketId: request.ticketId, from: 'Repairs' });
        }}
        onDecline={(request) => {
          decideSheet.current?.close();
          navigation.navigate('RejectTransferForm', { requestId: request.requestId, plate: request.plate, requesterName: request.requesterName, ticketId: request.ticketId });
        }}
        onApprove={async (replacement, name) => {
          if (!deciding) return;
          try {
            await sendApproval(deciding, replacement, name);
            decideSheet.current?.close();
            setDeciding(null);
            void signoff.refresh();
          } catch (error) {
            if (decisionRefused(error)) {
              // Someone else decided first: the row goes, and the queue is read again
              const gone = deciding.requestId;
              decideSheet.current?.close();
              setQueue((current) => (current ? withoutDecided(current, (id) => id === gone) : current));
              void loadQueue();
            }
          }
        }}
      />
    </>
  );
}

/** AC-23: a hold to confirm, laid out like the transfer rows. An ended one says work went on. */
function HoldRow({ item, onPress }: { item: HoldToDecideItem; onPress: () => void }) {
  const late = !item.endedAt && item.expectedAt ? holdIsLate({ expectedAt: item.expectedAt, late: item.late }, new Date()) : false;
  const text = toCheckRowText(item);
  return (
    <Row label={text} onPress={onPress}>
      <View style={styles.swap}>
        <CirclePause size={ICON.lg} color={ui.soonFg} strokeWidth={ICON.stroke} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.top}>
          <Plate plate={item.plate} />
          <Text style={type.cap}>{ago(item.startedAt)}</Text>
        </View>
        <Text style={styles.line}>{text}</Text>
        {item.endedAt ? <Text style={[type.cap, { marginTop: 2 }]}>Work went on before anyone decided</Text> : null}
        {late ? <Text style={[styles.again, { marginTop: 2, color: ui.lateFg }]}>{lateLabel(item.reasonCode)}</Text> : null}
      </View>
      <ChevronRight size={ICON.md} color={ui.faint} strokeWidth={ICON.stroke} />
    </Row>
  );
}

/** A transfer request, laid out like the Verify rows: plate and age, the reason, who asks. */
function TransferRow({ item, onPress }: { item: TransferQueueItem; onPress: () => void }) {
  return (
    <Row label={`Transfer request for ${item.vehiclePlate} from ${item.requesterName}, ${item.reason}`} onPress={onPress}>
      <View style={styles.swap}>
        <ArrowLeftRight size={ICON.lg} color={ui.soonFg} strokeWidth={ICON.stroke} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.top}>
          <Plate plate={item.vehiclePlate} />
          <Text style={type.cap}>{ago(item.createdAt)}</Text>
        </View>
        <Text style={styles.line}>
          {item.reason}
        </Text>
        <Text style={[type.cap, { marginTop: 2 }]}>
          From {item.requesterName}
        </Text>
      </View>
      <ChevronRight size={ICON.md} color={ui.faint} strokeWidth={ICON.stroke} />
    </Row>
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
    <Row label={`Check ${ticket.vehiclePlate}, ${issueText(ticket.issueDescription)}`} onPress={onPress} style={{ alignItems: 'flex-start' }}>
      <View>
        {ticket.afterPhotoThumbUrl ? (
          <SignedThumb uri={ticket.afterPhotoThumbUrl} readAt={readAt} />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <ImageIcon size={ICON.md} color={ui.faint} />
          </View>
        )}
        {ticket.afterPhotoCount ? (
          <Text style={styles.thumbCount} maxFontSizeMultiplier={1.2}>
            {ticket.afterPhotoCount}
          </Text>
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        {/* The due pill shares the plate's line, so the facts below keep the row's full width (R5) */}
        <View style={styles.top}>
          <Plate plate={ticket.vehiclePlate} />
          <DueTag pill={duePill(ticket)} />
        </View>
        <Text style={styles.line} numberOfLines={2}>
          {issueText(ticket.issueDescription)}
        </Text>
        <Text style={[type.cap, { marginTop: 2 }]}>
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
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  again: { fontWeight: '600', color: ui.soonFg },
  thumbCount: { position: 'absolute', right: 4, bottom: 4, fontSize: 11, fontWeight: '700', color: '#ffffff', backgroundColor: 'rgba(15,20,69,0.7)', borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' },
  thumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: ui.chip },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  swap: { width: 52, height: 52, borderRadius: 26, backgroundColor: ui.soonBg, alignItems: 'center', justifyContent: 'center' },
});
