import { useFocusEffect } from '@react-navigation/native';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Undo2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PhotoViewer } from '../components/ticket/OtherTabs';
import { FixedBox, PhotoTile } from '../components/ticket/pieces';
import { ticketOpened } from '../events';
import { useTicket } from '../hooks/useTicket';
import { useTicketPhotos } from '../hooks/useTicketPhotos';
import { ago } from '../logic/format';
import { phoneMoves } from '../logic/moves';
import { dueChip, hoursText, stepProgress } from '../logic/myTickets';
import { viewerPages } from '../logic/photoViewer';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import type { TicketDetail, TicketIssue } from '../types';
import { showToast } from '../ui/feedback';
import { Button, Card, DueChip, ErrorLine, Plate, SkeletonRows } from '../ui/primitives';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, the chief's review (Q1, AC-26 to AC-28, AC-30): the After photos, what
// fixed each issue, then Return or Verify and close. Both open their full screen forms
// (ChiefForms.tsx) and go straight to the server, never queued.

export function ChiefReviewRoute({ navigation, route }: RepairsScreenProps<'Review'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const photos = useTicketPhotos(userId, ticketId, ticket?.workStartedAt ?? null, Boolean(ticket), !offline, state.waiting);
  const [shown, setShown] = useState<string | null>(null);
  // A pull shows the spinner until both the ticket and its photos are back
  const [pulling, setPulling] = useState(false);
  const pull = () => {
    setPulling(true);
    void Promise.allSettled([state.reload(), photos.reload()]).finally(() => setPulling(false));
  };

  useEffect(() => ticketOpened(ticketId), [ticketId]);

  useFocusEffect(
    useCallback(() => {
      void state.reload();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  // AC-2: a ticket that answers 404 says so and goes back
  useEffect(() => {
    if (state.error && /not found|404|can't open/i.test(state.error)) {
      showToast("You can't open this ticket anymore", { kind: 'refused' });
      navigation.goBack();
    }
  }, [navigation, state.error]);

  const top = (
    <Pressable onPress={() => navigation.goBack()} style={styles.back} accessibilityRole="button" accessibilityLabel="Back to Repairs">
      <ChevronLeft size={24} color={ui.navy} />
      <Text style={styles.backText}>Repairs</Text>
    </Pressable>
  );
  if (!ticket) {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        {top}
        {state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={3} />}
      </View>
    );
  }

  const hours = ticket.issues.reduce((sum, issue) => sum + (issue.hoursSpent ?? 0), 0);
  const facts = [
    `${ticket.issues.length} ${ticket.issues.length === 1 ? 'issue' : 'issues'}`,
    hours > 0 ? `${hoursText(hours)} of work` : '',
    ticket.vehicleModel,
    ticket.garageLocation,
  ].filter(Boolean);
  const checking = ticket.status === 'FOR_VERIFICATION';
  const moves = checking ? phoneMoves(ticket) : [];
  const canReturn = moves.some((move) => move.to === 'IN_PROGRESS');
  const canClose = moves.some((move) => move.to === 'CLOSED');
  const pages = viewerPages(photos.before, photos.after, []);

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      {top}
      <ScrollView contentContainerStyle={styles.stack} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} colors={[ui.navy]} />}>
        <View style={styles.head}>
          <View style={styles.headTop}>
            <Plate plate={ticket.vehiclePlate} size={26} />
            <DueChip chip={dueChip(ticket)} />
          </View>
          <Text style={styles.who}>
            {ticket.mechanics.map((one) => one.name).join(', ') || 'No mechanic'}
            {checking && ticket.statusChangedAt ? ` · sent ${ago(ticket.statusChangedAt)}` : ''}
          </Text>
          <Text style={type.cap}>{facts.join(' · ')}</Text>
        </View>
        {checking && ticket.lastRejection ? (
          <View style={styles.again}>
            <Text style={styles.againText}>
              <Text style={{ fontWeight: '700' }}>Sent again.</Text> {ticket.lastRejection.byName} returned it {ago(ticket.lastRejection.at)}: “{ticket.lastRejection.remarks}”
            </Text>
          </View>
        ) : null}
        {!checking ? <Text style={type.row}>This job isn&apos;t waiting for your check anymore.</Text> : null}
        <Card style={styles.photosCard}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>
              After photos <Text style={type.cap}>{photos.after.length}</Text>
            </Text>
            {photos.before.length > 0 ? (
              <Pressable onPress={() => setShown(photos.before[0]!.id)} hitSlop={12} accessibilityRole="button">
                <Text style={styles.link}>Before and after</Text>
              </Pressable>
            ) : null}
          </View>
          {photos.after.length === 0 ? <Text style={type.row}>{offline ? 'Photos need a connection.' : (photos.loadError ?? 'No After photo on this ticket.')}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {photos.after.map((photo) => (
              <PhotoTile key={photo.id} uri={photo.thumbnailUrl ?? photo.url} at={photo.createdAt} size={96} label="After photo" onPress={() => setShown(photo.id)} />
            ))}
          </ScrollView>
        </Card>
        {ticket.issues.map((issue) => (
          <ReviewIssue key={issue.id} issue={issue} />
        ))}
        <Pressable onPress={() => navigation.navigate('Ticket', { ticketId })} style={styles.full} accessibilityRole="button">
          <Text style={styles.link}>Open the full ticket</Text>
          <ChevronRight size={16} color={ui.navy} />
        </Pressable>
      </ScrollView>
      {canReturn || canClose ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          {offline ? <Text style={type.row}>Decisions need a connection</Text> : null}
          <View style={styles.barRow}>
            {canReturn ? <Button label="Return" icon={Undo2} tone="line" disabled={offline} style={canClose ? { width: 128 } : { flex: 1 }} onPress={() => navigation.navigate('ReturnForm', { ticketId })} /> : null}
            {canClose ? <Button label="Verify and close" icon={Check} disabled={offline} style={{ flex: 1 }} onPress={() => navigation.navigate('VerifyCloseForm', { ticketId })} /> : null}
          </View>
        </View>
      ) : null}
      {shown ? <PhotoViewer userId={userId} ticketId={ticketId} pages={pages} startKey={shown} onClose={() => setShown(null)} /> : null}
    </View>
  );
}

function ReviewIssue({ issue }: { issue: TicketIssue }) {
  const [open, setOpen] = useState(false);
  const progress = stepProgress({ issues: [issue] });
  const steps = [...issue.steps].sort((a, b) => a.position - b.position);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <Card style={styles.issue}>
      <View style={styles.cardHead}>
        <Text style={styles.cardTitle}>{issue.description}</Text>
        {issue.hoursSpent ? <Text style={type.cap}>{hoursText(issue.hoursSpent)}</Text> : null}
      </View>
      {issue.resolutionNote || issue.followedKnownFix ? (
        <FixedBox label={issue.followedKnownFix ? 'Followed the known fix' : 'What fixed it'} text={issue.resolutionNote ?? issue.knowledgeEntry?.name ?? null} />
      ) : null}
      {steps.length > 0 ? (
        <Pressable onPress={() => setOpen(!open)} style={styles.fold} accessibilityRole="button" accessibilityState={{ expanded: open }}>
          <Text style={[styles.foldText, progress.ticked < progress.total && { color: ui.soonFg }]}>
            {progress.ticked === progress.total ? `All ${progress.total} steps done` : `${progress.ticked} of ${progress.total} steps done`}
          </Text>
          <Chevron size={18} color={ui.muted} />
        </Pressable>
      ) : null}
      {open
        ? steps.map((step) => (
            <View key={step.id} style={styles.step}>
              <View style={[styles.box, Boolean(step.checkedAt) && styles.boxOn]}>{step.checkedAt ? <Check size={12} color="#ffffff" strokeWidth={3.2} /> : null}</View>
              <Text style={[type.body, { flex: 1 }]}>{step.text}</Text>
            </View>
          ))
        : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', minHeight: 56, paddingLeft: 8, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: '600', fontSize: 16 },
  stack: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  head: { paddingHorizontal: 4, paddingBottom: 4, gap: 4 },
  headTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  who: { fontSize: 15, color: ui.inkSoft },
  again: { padding: 14, borderRadius: 16, backgroundColor: '#fff8e1', borderWidth: 1, borderColor: ui.backRing },
  againText: { fontSize: 14, lineHeight: 20, color: '#5c3800' },
  photosCard: { padding: 14, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '600', lineHeight: 21, color: ui.ink },
  link: { color: ui.navy, fontWeight: '600', fontSize: 14 },
  issue: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, gap: 10 },
  fold: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  foldText: { fontSize: 14, fontWeight: '600', color: ui.body },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingBottom: 10 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: '#c3c9d6', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  full: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 8 },
  barRow: { flexDirection: 'row', gap: 10 },
});
