import { useFocusEffect } from '@react-navigation/native';
import { Check, ChevronLeft, ChevronRight, CircleCheck, ClipboardList, Clock, ReceiptText, Undo2, X } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { issueCategory, issueText } from '../logic/issueText';
import { PhotoViewer } from '../components/ticket/OtherTabs';
import { PhotoTile } from '../components/ticket/pieces';
import { ticketOpened } from '../events';
import { useReviewMarks } from '../hooks/useReviewMarks';
import { useTicket } from '../hooks/useTicket';
import { useTicketPhotos } from '../hooks/useTicketPhotos';
import { ago, initials } from '../logic/format';
import { canEditCosts, costsLine } from '../logic/costs';
import { typicalHoursOf } from '../logic/forms';
import { phoneMoves } from '../logic/moves';
import { dueChip, hoursText, stepProgress } from '../logic/myTickets';
import { viewerPages } from '../logic/photoViewer';
import { hoursAgainstTypical, returnNoteFrom, reviewBar, reviewCount, reviewProgress } from '../logic/review';
import { formatManilaTime } from '../logic/timeLog';
import { checksFor, checksHeading, flagLabel, usualTimeBarShare, verifyHoursLine } from '../logic/verifyChecks';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import type { IssueMark, TicketDetail, TicketIssue, VerifyChecks } from '../types';
import { haptic, showNeedsConnection, showToast } from '../ui/feedback';
import { Button, Card, DueChip, ErrorLine, Plate, SkeletonRows } from '../ui/primitives';
import { ICON, TOUCH, radius, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, the chief's review (Q1, AC-26 to AC-28, AC-30), board D2 V2b: the
// photos, then each issue checked as Looks good or Not fixed (AC-42), then Return or Verify and
// close; Verify turns on once every issue looks good, and Not fixed issues start the return note. Both open their full screen forms
// (ChiefForms.tsx) and go straight to the server, never queued.

export function ChiefReviewRoute({ navigation, route }: RepairsScreenProps<'Review'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const photos = useTicketPhotos(userId, ticketId, ticket?.workStartedAt ?? null, Boolean(ticket), !offline, state.waiting);
  const { reload } = state;
  const reloadTicket = useCallback(() => void reload(), [reload]);
  const [shown, setShown] = useState<string | null>(null);
  /** Marked issues fold to one line; a tap opens one again. */
  const [reopened, setReopened] = useState<ReadonlySet<string>>(new Set());
  const { marks, setMark } = useReviewMarks(ticket, !offline, reloadTicket);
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
      <ChevronLeft size={ICON.lg} color={ui.navy} />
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

  const checking = ticket.status === 'FOR_VERIFICATION';
  const moves = checking ? phoneMoves(ticket) : [];
  const canReturn = moves.some((move) => move.to === 'IN_PROGRESS');
  const canCloseMove = moves.some((move) => move.to === 'CLOSED');
  const pages = viewerPages(photos.before, photos.after, []);
  const count = reviewCount(ticket.issues, marks);
  const progress = reviewProgress(count);
  const bar = reviewBar(count);
  const who = ticket.mechanics[0]?.name ?? null;
  const others = ticket.mechanics.length - 1;

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      {top}
      <ScrollView contentContainerStyle={styles.stack} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} colors={[ui.navy]} />}>
        {/* V2b header: the plate and due chip, then who sent it and when */}
        <View style={styles.head}>
          <View style={styles.headTop}>
            <Plate plate={ticket.vehiclePlate} size={26} />
            <DueChip chip={dueChip(ticket)} />
          </View>
          <View style={styles.sender}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{who ? initials(who) : '?'}</Text>
            </View>
            <Text style={styles.senderName}>
              {who ?? 'No mechanic'}
              {others > 0 ? ` +${others}` : ''}
            </Text>
            {checking && ticket.statusChangedAt ? <Text style={type.cap}>Sent {ago(ticket.statusChangedAt)}</Text> : null}
          </View>
        </View>
        {checking && ticket.lastRejection ? (
          <View style={styles.again}>
            <Text style={styles.againText}>
              <Text style={{ fontWeight: '700' }}>Sent again.</Text> {ticket.lastRejection.byName} returned it {ago(ticket.lastRejection.at)}: “{ticket.lastRejection.remarks}”
            </Text>
          </View>
        ) : null}
        {!checking ? <Text style={type.row}>This job isn&apos;t waiting for your check anymore.</Text> : null}
        <PhotosCard before={photos.before} after={photos.after} empty={offline ? 'Photos need a connection.' : (photos.loadError ?? 'No photos on this ticket.')} onOpen={setShown} />
        {ticket.verifyChecks ? <VerifyChecksCard ticket={ticket} checks={ticket.verifyChecks} /> : null}
        <View style={styles.issuesHead}>
          <Text style={styles.issuesTitle}>
            {ticket.issues.length} {ticket.issues.length === 1 ? 'issue' : 'issues'}
          </Text>
          {checking ? <Text style={[styles.progress, { color: progress.tone === 'bad' ? ui.lateFg : progress.tone === 'ok' ? ui.ok : ui.muted }]}>{progress.text}</Text> : null}
        </View>
        {ticket.issues.map((issue) => (
          <IssueCheck
            key={issue.id}
            issue={issue}
            mark={marks[issue.id] ?? null}
            checking={checking}
            hasVerifyChecks={Boolean(ticket.verifyChecks)}
            open={!marks[issue.id] || reopened.has(issue.id)}
            onMark={(mark) => {
              haptic.tick();
              setReopened((now) => {
                const next = new Set(now);
                next.delete(issue.id);
                return next;
              });
              setMark(issue.id, mark);
            }}
            onReopen={() => setReopened((now) => new Set(now).add(issue.id))}
          />
        ))}
        {canEditCosts(ticket) ? (
          // QA: the chief orders the parts and knows the prices, so costs are a tap away in review
          <Pressable
            onPress={() => (offline ? showNeedsConnection() : navigation.navigate('CostsForm', { ticketId }))}
            style={({ pressed }) => [styles.full, pressed && { backgroundColor: ui.softPress }]}
            accessibilityRole="button"
            accessibilityLabel="Costs and parts"
          >
            <ReceiptText size={ICON.lg} color={ui.muted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.fullTitle}>Costs and parts</Text>
              <Text style={type.cap}>{costsLine(ticket)}</Text>
            </View>
            <ChevronRight size={ICON.md} color={ui.muted} />
          </Pressable>
        ) : null}
        <Pressable onPress={() => navigation.navigate('Ticket', { ticketId })} style={({ pressed }) => [styles.full, pressed && { backgroundColor: ui.softPress }]} accessibilityRole="button" accessibilityLabel="Open the full ticket">
          <ClipboardList size={ICON.lg} color={ui.muted} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.fullTitle}>Full ticket</Text>
            <Text style={type.cap}>
              {[ticket.vehicleModel, ticket.repairNumber].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <ChevronRight size={ICON.md} color={ui.muted} />
        </Pressable>
      </ScrollView>
      {canReturn || canCloseMove ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.barRow}>
            {canReturn ? (
              <Button
                label="Return"
                icon={Undo2}
                tone={bar.returnMain ? 'navy' : 'soft'}
                style={canCloseMove ? { minWidth: 112 } : { flex: 1 }}
                onPress={() => (offline ? showNeedsConnection() : navigation.navigate('ReturnForm', { ticketId, remarks: returnNoteFrom(ticket.issues, marks) }))}
              />
            ) : null}
            {canCloseMove ? (
              <Button
                label={bar.closeLabel}
                icon={bar.canClose ? Check : undefined}
                tone={bar.canClose ? 'navy' : 'soft'}
                disabled={!bar.canClose}
                style={{ flex: 1 }}
                onPress={() => (offline ? showNeedsConnection() : navigation.navigate('VerifyCloseForm', { ticketId }))}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      {shown ? <PhotoViewer userId={userId} ticketId={ticketId} pages={pages} startKey={shown} onClose={() => setShown(null)} /> : null}
    </View>
  );
}

type Photo = ReturnType<typeof useTicketPhotos>['after'][number];

/** The ticket's photos once, Before then After, each group labelled once (photos are per ticket). */
function PhotosCard({ before, after, empty, onOpen }: { before: Photo[]; after: Photo[]; empty: string; onOpen: (id: string) => void }) {
  if (before.length === 0 && after.length === 0) {
    return (
      <Card style={styles.photosCard}>
        <Text style={type.row}>{empty}</Text>
      </Card>
    );
  }
  const group = (label: string, list: Photo[]) =>
    list.length > 0 ? (
      <View>
        <Text style={styles.groupLabel}>{label}</Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {list.map((photo) => (
            <PhotoTile key={photo.id} uri={photo.thumbnailUrl ?? photo.url} size={64} label={`${label} photo`} onPress={() => onOpen(photo.id)} />
          ))}
        </View>
      </View>
    ) : null;
  return (
    <Card style={styles.photosCard}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14 }}>
        {group('Before', before)}
        {before.length > 0 && after.length > 0 ? <View style={styles.groupLine} /> : null}
        {group('After', after)}
      </ScrollView>
    </Card>
  );
}

/** Spec 0039, AC-25: Things to look at panel, stacked card with count, bar, hours line and amber pills. */
function VerifyChecksCard({ ticket, checks }: { ticket: TicketDetail; checks: VerifyChecks }) {
  const closed = ticket.status === 'CLOSED';
  const heading = checksHeading(checks.count);
  const ticketPills = checks.flags
    .map((flag) => ({ flag, label: flagLabel(flag) }))
    .filter((entry): entry is { flag: string; label: string } => entry.label !== null);

  return (
    <Card style={styles.checksCard}>
      <Text style={styles.checksHeading} accessibilityRole="header">
        {closed ? (
          'Closed after review'
        ) : heading.count ? (
          <>
            <Text style={styles.checksCount}>{heading.count}</Text> {heading.text}
          </>
        ) : (
          heading.text
        )}
      </Text>
      {ticketPills.length > 0 ? (
        <View style={styles.pillRow}>
          {ticketPills.map((pill) => (
            <View key={pill.flag} style={styles.amberPill}>
              <Text style={styles.amberPillText} maxFontSizeMultiplier={1.3}>{pill.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {ticket.issues.map((issue, index) => {
        const issueCheck = checksFor(checks, issue.id);
        if (!issueCheck) return null;
        const barShare = usualTimeBarShare(issueCheck.loggedHours, issueCheck.usualHours);
        const hoursLine = verifyHoursLine(issueCheck);
        const pills = issueCheck.flags
          .map((flag) => ({ flag, label: flagLabel(flag, issueCheck) }))
          .filter((entry): entry is { flag: string; label: string } => entry.label !== null);
        return (
          <View key={issue.id} style={[styles.checkIssue, index > 0 && styles.checkIssueDivider]}>
            <Text style={styles.checkIssueTitle}>{issueText(issue.description)}</Text>
            {barShare !== null ? (
              <View style={styles.usualBarTrack} accessibilityLabel="Logged hours against usual time">
                <View style={[styles.usualBarFill, { width: `${Math.round(barShare * 100)}%` }]} />
                <View style={styles.usualBarTick} />
              </View>
            ) : null}
            {hoursLine ? <Text style={styles.checkHoursLine}>{hoursLine}</Text> : null}
            {pills.length > 0 ? (
              <View style={styles.pillRow}>
                {pills.map((pill) => (
                  <View key={pill.flag} style={styles.pillItem}>
                    <View style={styles.amberPill}>
                      <Text style={styles.amberPillText} maxFontSizeMultiplier={1.3}>{pill.label}</Text>
                    </View>
                    {pill.flag === 'STEPS_NOT_TICKED' && issueCheck.firstUntickedStep ? (
                      <Text style={styles.untickedStep} numberOfLines={2}>
                        {issueCheck.firstUntickedStep}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.inLine}>In line</Text>
            )}
          </View>
        );
      })}
      {closed && ticket.closedAt ? (
        <Text style={styles.closedAt}>Closed at {formatManilaTime(ticket.closedAt)}</Text>
      ) : null}
    </Card>
  );
}

/** V2b: one issue to check. Open until marked, then folded to one line (tap to open it again). */
function IssueCheck({
  issue,
  mark,
  checking,
  hasVerifyChecks,
  open,
  onMark,
  onReopen,
}: {
  issue: TicketIssue;
  mark: IssueMark | null;
  checking: boolean;
  hasVerifyChecks: boolean;
  open: boolean;
  onMark: (mark: IssueMark) => void;
  onReopen: () => void;
}) {
  const bad = mark === 'NOT_FIXED';
  if (!open && mark) {
    return (
      <Card style={bad ? styles.ringBad : undefined}>
        <Pressable onPress={onReopen} style={styles.folded} accessibilityRole="button" accessibilityLabel={`${issueText(issue.description)}, ${bad ? 'not fixed' : 'looks good'}. Open it again`}>
          <View style={[styles.markDot, { backgroundColor: bad ? ui.lateBg : ui.okBg }]}>{bad ? <X size={ICON.md} color={ui.lateFg} strokeWidth={ICON.stroke} /> : <Check size={ICON.md} color={ui.ok} strokeWidth={ICON.stroke} />}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.foldTitle} numberOfLines={2}>
              {issueText(issue.description)}
            </Text>
            {bad ? <Text style={type.cap}>Goes in the return note</Text> : null}
          </View>
          <Text style={[styles.markText, { color: bad ? ui.lateFg : ui.ok }]}>{bad ? 'Not fixed' : 'Looks good'}</Text>
        </Pressable>
      </Card>
    );
  }
  const progress = stepProgress({ issues: [issue] });
  const typical = typicalHoursOf(issue);
  const over = hoursAgainstTypical(issue.hoursSpent, typical).over;
  const fix = issue.resolutionNote?.trim() || (issue.followedKnownFix ? (issue.knowledgeEntry?.name ?? null) : null);
  return (
    <Card style={[styles.issue, bad ? styles.ringBad : null]}>
      <View style={styles.issueTop}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.issueTitle, { flex: 0 }]}>{issueText(issue.description)}</Text>
          {issueCategory(issue) ? <Text style={[type.cap, { marginTop: 2 }]}>{issueCategory(issue)}</Text> : null}
        </View>
        {issue.knowledgeEntry ? (
          <Text style={styles.chip} maxFontSizeMultiplier={1.3}>
            Guide
          </Text>
        ) : null}
      </View>
      {fix ? <Text style={styles.fix}>{fix}</Text> : null}
      <View style={styles.facts}>
        {issue.hoursSpent ? (
          <View style={styles.fact}>
            <Clock size={ICON.md} color={ui.muted} />
            <Text style={styles.factText}>
              {hoursText(issue.hoursSpent)}
              {!hasVerifyChecks && over && typical ? <Text style={{ color: ui.soonFg }}> · typical {hoursText(typical)}</Text> : null}
            </Text>
          </View>
        ) : null}
        {progress.total > 0 ? (
          <View style={styles.fact}>
            <CircleCheck size={ICON.md} color={progress.ticked === progress.total ? ui.ok : ui.soonFg} strokeWidth={ICON.stroke} />
            <Text style={styles.factText}>
              {progress.ticked}/{progress.total} steps
            </Text>
          </View>
        ) : null}
      </View>
      {checking ? (
        <View style={styles.marks}>
          <Pressable onPress={() => onMark('GOOD')} style={({ pressed }) => [styles.markButton, styles.good, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ selected: mark === 'GOOD' }}>
            <Check size={ICON.md} color={ui.ok} strokeWidth={ICON.stroke} />
            <Text style={[styles.markLabel, { color: ui.ok }]}>Looks good</Text>
          </Pressable>
          <Pressable onPress={() => onMark('NOT_FIXED')} style={({ pressed }) => [styles.markButton, styles.notFixed, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ selected: bad }}>
            <Text style={[styles.markLabel, { color: ui.lateFg }]}>Not fixed</Text>
          </Pressable>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', minHeight: 56, paddingLeft: 8, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: '600', fontSize: 16 },
  stack: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  head: { paddingHorizontal: 4, paddingBottom: 6, gap: 10 },
  headTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  sender: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 12, fontWeight: '700', color: ui.navy },
  senderName: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '600', color: ui.ink },
  again: { padding: 14, borderRadius: 16, backgroundColor: '#fff8e1', borderWidth: 1, borderColor: ui.backRing },
  againText: { fontSize: 14, lineHeight: 20, color: '#5c3800' },
  photosCard: { padding: 14 },
  checksCard: { padding: 14, gap: 10 },
  checksHeading: { fontSize: 16, fontWeight: '700', color: ui.ink },
  checksCount: { color: ui.lateFg, fontWeight: '700' },
  checkIssue: { gap: 6 },
  checkIssueDivider: { paddingTop: 10, borderTopWidth: 1, borderTopColor: ui.hairline },
  checkIssueTitle: { fontSize: 14, fontWeight: '600', color: ui.ink },
  usualBarTrack: { height: 8, borderRadius: 4, backgroundColor: ui.soft, overflow: 'hidden', justifyContent: 'center' },
  usualBarFill: { height: 8, borderRadius: 4, backgroundColor: ui.navy },
  usualBarTick: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, backgroundColor: ui.inkSoft },
  checkHoursLine: { fontSize: 13, color: ui.body },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  pillItem: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  amberPill: { backgroundColor: ui.soonBg, borderRadius: radius.tag, paddingHorizontal: 8, paddingVertical: 4 },
  amberPillText: { fontSize: 12, fontWeight: '600', color: ui.soonFg },
  untickedStep: { fontSize: 12, color: ui.muted, flexShrink: 1 },
  inLine: { fontSize: 13, fontWeight: '600', color: ui.ok },
  closedAt: { fontSize: 12, color: ui.muted, marginTop: 2 },
  groupLabel: { fontSize: 12, fontWeight: '600', color: ui.muted, marginBottom: 5, marginLeft: 2 },
  groupLine: { width: 1, backgroundColor: ui.tabLine },
  issuesHead: { flexDirection: 'row', alignItems: 'baseline', marginTop: 10, marginHorizontal: 4 },
  issuesTitle: { fontSize: 13, fontWeight: '600', color: ui.muted, letterSpacing: 0.3, textTransform: 'uppercase' },
  progress: { marginLeft: 'auto', fontSize: 13, fontWeight: '600' },
  issue: { padding: 14, gap: 10 },
  ringBad: { borderWidth: 1.5, borderColor: '#f1b8b2' },
  issueTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  issueTitle: { flex: 1, fontSize: 17, fontWeight: '600', color: ui.ink },
  chip: { fontSize: 12, fontWeight: '600', color: ui.navy, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  fix: { fontSize: 14, lineHeight: 20, color: ui.ink },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'center' },
  fact: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  factText: { fontSize: 13, color: ui.body },
  marks: { flexDirection: 'row', gap: 8, marginTop: 2 },
  markButton: { minHeight: TOUCH, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8 },
  good: { flex: 1, backgroundColor: ui.okBg },
  notFixed: { backgroundColor: ui.card, borderWidth: 1.5, borderColor: ui.trackerIdle },
  pressed: { transform: [{ scale: 0.97 }] },
  markLabel: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  folded: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 8 },
  markDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  foldTitle: { fontSize: 16, fontWeight: '600', color: ui.ink },
  markText: { fontSize: 13, fontWeight: '600' },
  full: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, marginTop: 4, borderRadius: 20, backgroundColor: ui.card },
  fullTitle: { fontSize: 15, fontWeight: '600', color: ui.ink },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 8 },
  barRow: { flexDirection: 'row', gap: 10 },
});
