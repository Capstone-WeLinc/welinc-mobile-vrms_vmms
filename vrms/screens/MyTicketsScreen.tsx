import { useFocusEffect } from '@react-navigation/native';

import { AlertTriangle, ArrowLeftRight, CheckCircle2, ChevronLeft, ChevronRight, Clock, Inbox as InboxIcon, RotateCcw, Search, Wrench } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { holdIsLate, holdRowText } from '../logic/hold';
import { issueLines, issueText } from '../logic/issueText';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { queueTransferWithdraw } from '../actions';
import { useRepairsHome } from '../hooks/useRepairsHome';
import { useCheckedByYou } from '../hooks/useCheckedByYou';
import { useTeam } from '../hooks/useTeam';
import { useGaragePick } from '../hooks/useGaragePick';
import { GaragePicker } from '../components/GaragePicker';
import { useQueueCounts } from '../hooks/useQueueCounts';
import {
  doneGroups,
  doneLine,
  duePill,
  priorityTag,
  sentBackTimes,
  stepProgress,
  type WaitingCard,
} from '../logic/myTickets';
import { showsOpenList } from '../logic/openTickets';
import { firstTab, type TabKey } from '../logic/permissions';
import { todayDurationLabel } from '../logic/timeLog';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { refreshClockFromServer, useClock } from '../sync/clockStore';
import type { TicketDetail, TicketView } from '../types';
import { haptic, showQueued, showToast } from '../ui/feedback';
import {
  Button,
  Card,
  Divider,
  DueTag,
  EmptyState,
  ErrorLine,
  IconButton,
  IconWell,
  OfflinePill,
  Plate,
  PriorityTag,
  Row,
  SectionHead,
  Segments,
  SkeletonRows,
  StepRing,
  Tracker,
  UnderlineTabs,
} from '../ui/primitives';
import { type SheetHandle } from '../ui/Sheet';
import { ICON, type, ui } from '../ui/tokens';
import { CheckedRows } from '../components/CheckedRows';
import { TeamView } from './TeamView';
import { ToCheckView } from './ToCheckView';
import { FreshnessCaption } from '../components/FreshnessCaption';
import { formatClock, formatDay, formatWeekday } from '../logic/format';

// VRMS spec 0035 child 0002, K6 (AC-7 to AC-11): the Repairs tab's home. Big title, search,
// the tab strip from the permission keys, To do in three sections, Waiting cards, Done by week.
// D4b M1: a chief gets To check, My work and Team; what is done sits at the foot of the first two,
// and its All link opens the whole list in place.

const TAB_LABEL: Record<TabKey, string> = { toCheck: 'To check', myWork: 'My work', team: 'Team', toDo: 'To do', waiting: 'Waiting', done: 'Done' };

export function MyTicketsScreen({ navigation }: RepairsScreenProps<'MyTickets'>) {
  const { userId, refreshSignal, offline, permissions } = useVrmsSession();
  const garages = useGaragePick(permissions);
  const home = useRepairsHome(userId, refreshSignal);
  const counts = useQueueCounts(userId);
  const clock = useClock(userId);
  const todayLabel = todayDurationLabel(clock.todaySeconds);
  const insets = useSafeAreaInsets();
  const [toCheckCount, setToCheckCount] = useState(0);
  const [picked, setPicked] = useState<TabKey | null>(null);
  const tab = picked && home.tabs.includes(picked) ? picked : firstTab(home.tabs);
  const chief = home.tabs[0] === 'toCheck';
  const checked = useCheckedByYou(userId);
  const team = useTeam(userId, garages.garage);
  const [pulled, setPulled] = useState(0);
  const [all, setAll] = useState<'checked' | 'finished' | null>(null);
  const scroll = useRef<ScrollView>(null);

  const open = useCallback((ticket: Pick<TicketView, 'id'>) => navigation.navigate('Ticket', { ticketId: ticket.id, from: 'Repairs' }), [navigation]);

  // AC-11: a failed load with no cached copy shows Retry; with a copy, the copy
  const finished = tab === 'done' || all === 'finished';
  const list = finished ? home.done : home.mine;
  const showOffline = offline || list.offline;

  // To check owns its list (the garage filter), so it hands its loader up through this ref
  const loadMoreToCheck = useRef<(() => void) | null>(null);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Every list is paged 20 at a time: the next page comes when the scroll nears the end
    const more =
      all === 'checked'
        ? checked.loadMore
        : finished
          ? home.done.loadMore
          : all || tab === 'team'
            ? null
            : tab === 'toCheck'
              ? loadMoreToCheck.current
              : home.mine.loadMore;
    if (!more) return;
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 400) void more();
  };

  useFocusEffect(
    useCallback(() => {
      if (tab === 'toCheck') return;
      void home.mine.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  // Android back closes an All list first
  useFocusEffect(
    useCallback(() => {
      if (!all) return undefined;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        setAll(null);
        return true;
      });
      return () => back.remove();
    }, [all]),
  );

  const showAll = (which: 'checked' | 'finished' | null) => {
    setAll(which);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const refreshAll = () => {
    if (chief) setPulled((n) => n + 1);
    if (tab === 'team') void team.refresh();
    void home.refreshAll();
    void refreshClockFromServer(userId);
  };

  const tabs = home.tabs.map((key) => ({
    key,
    label: TAB_LABEL[key],
    badge: key === 'toCheck',
    count:
      key === 'toCheck'
        ? toCheckCount
        : key === 'myWork'
          ? home.mine.tickets.length
        : key === 'toDo'
          ? home.sections.sentBack.length + home.sections.inProgress.length + home.sections.toStart.length
          : key === 'waiting'
            ? home.waiting.length
            : undefined,
  }));

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.titleRow}>
        {all ? <IconButton icon={ChevronLeft} label="Back" tone="plain" onPress={() => showAll(null)} /> : null}
        <View style={styles.titleBlock}>
          <Text style={[all ? styles.allTitle : type.big, styles.titleText]} accessibilityRole="header">
            {all === 'checked' ? 'Checked by you' : all === 'finished' ? 'Finished' : 'Repairs'}
          </Text>
          {!all && todayLabel ? <Text style={styles.todayTime}>{todayLabel}</Text> : null}
        </View>
        {showOffline ? <OfflinePill label={counts.waiting > 0 ? `${counts.waiting} to send` : 'Offline'} /> : null}
        <IconButton icon={Search} label="Search your repairs" onPress={() => navigation.navigate('Search')} />
      </View>
      {chief && tabs.length > 1 && tab && !all ? <Segments tabs={tabs} current={tab} onChange={setPicked} /> : null}
      {chief && garages.choices && !all && (tab === 'toCheck' || tab === 'team') ? <GaragePicker choices={garages.choices} garageId={garages.garageId} onPick={garages.pick} /> : null}
      {!chief && tabs.length > 1 && tab ? <UnderlineTabs tabs={tabs} current={tab} onChange={setPicked} /> : null}
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.content}
        onScroll={onScroll}
        scrollEventThrottle={200}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={refreshAll} colors={[ui.navy]} />}
      >
        {counts.notApplied > 0 ? (
          <Pressable style={styles.notApplied} accessibilityRole="button" onPress={() => counts.firstNotAppliedTicket && open({ id: counts.firstNotAppliedTicket })}>
            <AlertTriangle size={ICON.md} color={ui.lateFg} strokeWidth={ICON.stroke} />
            <Text style={styles.notAppliedText}>
              <Text style={{ fontWeight: '700' }}>
                {counts.notApplied} {counts.notApplied === 1 ? 'change' : 'changes'} not applied.
              </Text>{' '}
              Open the job to see why.
            </Text>
            <ChevronRight size={ICON.md} color={ui.lateFg} />
          </Pressable>
        ) : null}
        {all !== 'checked' && (tab === 'toDo' || tab === 'waiting' || tab === 'done' || tab === 'myWork') ? (
          <FreshnessCaption fetchedAt={list.fetchedAt} failed={Boolean(list.error) && list.tickets.length > 0} offline={showOffline} onRetry={() => void list.refresh()} />
        ) : null}
        {all === 'checked' ? (
          <>
            <CheckedRows rows={checked.rows} open={open} />
            {checked.loadingMore ? <SkeletonRows count={1} /> : null}
          </>
        ) : null}
        {all === 'finished' ? <Done list={home.done} open={open} /> : null}
        {tab === 'toCheck' && !all ? (
          <ToCheckView onCount={setToCheckCount} navigation={navigation} checked={checked} onAllChecked={() => showAll('checked')} pulled={pulled + refreshSignal} garage={garages.garage} loadMoreRef={loadMoreToCheck} />
        ) : null}
        {tab === 'myWork' && !all ? <MyWork home={home} open={open} onAll={() => showAll('finished')} /> : null}
        {tab === 'team' ? <TeamView data={team} open={open} onAll={showsOpenList(permissions) ? (filter) => navigation.navigate('OpenTickets', { filter }) : undefined} /> : null}
        {tab === 'toDo' ? <ToDo home={home} open={open} onDone={() => setPicked('done')} /> : null}
        {tab === 'waiting' ? <Waiting cards={home.waiting} details={home.details} loading={home.mine.loading} open={open} userId={userId} offline={showOffline} /> : null}
        {tab === 'done' ? <Done list={home.done} open={open} /> : null}
        {tab === null ? <EmptyState icon={Wrench} title="Nothing to show here" body="Your role has no Repairs list on the phone." /> : null}
      </ScrollView>
    </View>
  );
}

type Home = ReturnType<typeof useRepairsHome>;

function ToDo({ home, open, onDone }: { home: Home; open: (ticket: TicketView) => void; onDone: () => void }) {
  const { sentBack, inProgress, toStart } = home.sections;
  if (home.mine.loading && home.mine.tickets.length === 0) return <SkeletonRows />;
  if (home.mine.error && home.mine.tickets.length === 0) return <ErrorLine message={home.mine.error} onRetry={() => void home.mine.refresh()} />;
  if (sentBack.length + inProgress.length + toStart.length === 0) {
    return (
      <>
        <EmptyState icon={Wrench} title="Nothing assigned to you" body="When the chief gives you a job, it shows up here and your phone tells you." />
        <Card style={styles.inset}>
          <Row label="Done jobs" onPress={onDone}>
            <IconWell icon={CheckCircle2} color={ui.ok} />
            <Text style={[type.body, { flex: 1, fontWeight: '600' }]}>Done jobs</Text>
            <ChevronRight size={ICON.lg} color={ui.faint} />
          </Row>
        </Card>
      </>
    );
  }
  return (
    <>
      {sentBack.length > 0 ? (
        <>
          <SectionHead title="Sent back to you" count={sentBack.length} />
          <Card style={[styles.inset, styles.sentBackCard]}>
            {sentBack.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider /> : null}
                <SentBackRow ticket={ticket} detail={home.details.get(ticket.id)} onPress={() => open(ticket)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {inProgress.length > 0 ? <TicketSection title="In progress" tickets={inProgress} open={open} /> : null}
      {toStart.length > 0 ? <TicketSection title="To start" tickets={toStart} open={open} /> : null}
    </>
  );
}

const FINISHED_SHOWN = 3;

/** D4b M1: the chief's own jobs, sent back first, then what they finished. */
function MyWork({ home, open, onAll }: { home: Home; open: (ticket: TicketView) => void; onAll: () => void }) {
  const { sentBack, inProgress, toStart } = home.sections;
  if (home.mine.loading && home.mine.tickets.length === 0) return <SkeletonRows />;
  if (home.mine.error && home.mine.tickets.length === 0) return <ErrorLine message={home.mine.error} onRetry={() => void home.mine.refresh()} />;
  const listed = [...sentBack, ...inProgress, ...toStart];
  // Sent to another chief, or anything else still open: last, so no job goes missing
  const jobs = [...listed, ...home.mine.tickets.filter((ticket) => !listed.includes(ticket))];
  const finished = doneGroups(home.done.tickets).flatMap((group) => group.tickets);
  return (
    <>
      {jobs.length > 0 ? (
        <>
          <SectionHead title="Working on" count={jobs.length} />
          <Card style={styles.inset}>
            {jobs.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider /> : null}
                {sentBack.includes(ticket) ? (
                  <SentBackRow ticket={ticket} detail={home.details.get(ticket.id)} onPress={() => open(ticket)} />
                ) : (
                  <TicketRow ticket={ticket} onPress={() => open(ticket)} />
                )}
              </View>
            ))}
          </Card>
        </>
      ) : (
        <EmptyState icon={Wrench} title="No jobs of your own" body="Jobs you take on yourself show here." />
      )}
      {finished.length > 0 ? (
        <>
          <SectionHead
            title="Finished"
            count={home.done.total ?? finished.length}
            action={(home.done.total ?? finished.length) > FINISHED_SHOWN ? { label: 'All', hint: 'All your finished jobs', onPress: onAll } : undefined}
          />
          <Card style={styles.inset}>
            {finished.slice(0, FINISHED_SHOWN).map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider inset={16} /> : null}
                <DoneRow ticket={ticket} onPress={() => open(ticket)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </>
  );
}

function TicketSection({ title, tickets, open }: { title: string; tickets: TicketView[]; open: (ticket: TicketView) => void }) {
  return (
    <>
      <SectionHead title={title} count={tickets.length} />
      <Card style={styles.inset}>
        {tickets.map((ticket, index) => (
          <View key={ticket.id}>
            {index > 0 ? <Divider /> : null}
            <TicketRow ticket={ticket} onPress={() => open(ticket)} />
          </View>
        ))}
      </Card>
    </>
  );
}

function TicketRow({ ticket, onPress }: { ticket: TicketView; onPress: () => void }) {
  const progress = stepProgress(ticket);
  const issue = issueLines(ticket);
  const next = ticket.status === 'IN_PROGRESS' ? progress.next : null;
  // Spec 0049, AC-22: a held ticket says when it comes back in place of its next step
  const held = holdRowText(ticket, new Date());
  const heldLate = Boolean(ticket.hold && ticket.status === 'ON_HOLD' && holdIsLate(ticket.hold, new Date()));
  const tag = ticket.status === 'FOR_VERIFICATION' ? 'Sent to check' : null;
  return (
    <Row label={`${ticket.vehiclePlate}, ${issueText(ticket.issueDescription)}`} onPress={onPress}>
      <StepRing ticked={progress.ticked} total={progress.total} />
      <View style={styles.rowMiddle}>
        <View style={styles.rowTop}>
          <Plate plate={ticket.vehiclePlate} />
          <PriorityTag label={priorityTag(ticket.priority)} />
          {tag ? (
            <Text style={styles.onHold} maxFontSizeMultiplier={1.3}>
              {tag}
            </Text>
          ) : null}
          {ticket.pendingCount ? <Text style={styles.pending}>Waiting to send</Text> : null}
        </View>
        <Text style={styles.issue} numberOfLines={2}>
          {issue.title}
        </Text>
        {issue.caption ? <Text style={styles.category}>{issue.caption}</Text> : null}
        {held ? (
          <Text style={[styles.nextStep, heldLate ? styles.heldLate : styles.held]} numberOfLines={1}>
            {held}
          </Text>
        ) : next ? (
          <Text style={styles.nextStep} numberOfLines={1}>
            Next: {next}
          </Text>
        ) : null}
      </View>
      <DueTag pill={duePill(ticket)} />
    </Row>
  );
}

function SentBackRow({ ticket, detail, onPress }: { ticket: TicketView; detail: TicketDetail | undefined; onPress: () => void }) {
  const rejection = detail?.lastRejection;
  const times = sentBackTimes(ticket);
  const issue = issueLines(ticket);
  return (
    <Row label={`Sent back: ${ticket.vehiclePlate}, ${issueText(ticket.issueDescription)}`} onPress={onPress} style={{ backgroundColor: ui.backRow }}>
      <IconWell icon={RotateCcw} bg={ui.backIcon} color={ui.soonFg} />
      <View style={styles.rowMiddle}>
        <View style={styles.rowTop}>
          <Plate plate={ticket.vehiclePlate} />
          <PriorityTag label={priorityTag(ticket.priority)} />
        </View>
        <Text style={styles.issue} numberOfLines={2}>
          {issue.title}
        </Text>
        {issue.caption ? <Text style={styles.category}>{issue.caption}</Text> : null}
        {rejection ? (
          <Text style={styles.remark} numberOfLines={2}>
            {rejection.byName}: “{rejection.remarks}”
          </Text>
        ) : null}
        {times ? <Text style={styles.times}>{times}</Text> : null}
      </View>
      <DueTag pill={duePill(ticket)} />
    </Row>
  );
}

/** "Mon 14:20" */
const time = (iso: string) => `${formatWeekday(iso)} ${formatClock(iso)}`;

function Waiting({
  cards,
  details,
  loading,
  open,
  userId,
  offline,
}: {
  cards: WaitingCard[];
  details: Map<string, TicketDetail>;
  loading: boolean;
  open: (ticket: TicketView) => void;
  userId: string;
  offline: boolean;
}) {
  const confirm = useRef<SheetHandle>(null);
  const [withdrawing, setWithdrawing] = useState<WaitingCard | null>(null);
  if (loading && cards.length === 0) return <SkeletonRows count={2} />;
  if (cards.length === 0) return <EmptyState icon={Clock} title="Nothing waiting on others" body="Jobs you send to the chief and transfers you ask for show here." />;

  const withdraw = async () => {
    if (withdrawing?.kind !== 'transfer') return;
    confirm.current?.close();
    await queueTransferWithdraw(userId, withdrawing.ticket.id, withdrawing.request.id);
    haptic.success();
    if (offline) showQueued('Withdraw saved on this phone');
    else showToast('Request withdrawn');
  };

  return (
    <View style={styles.cards}>
      {cards.map((card) => (
        <Card key={`${card.kind}-${card.ticket.id}`} style={styles.waitCard}>
          <View style={styles.rowTop}>
            <Plate plate={card.ticket.vehiclePlate} />
            <Text style={[type.cap, { marginLeft: 'auto' }]}>{card.kind === 'verification' ? 'With the chief' : 'Transfer asked'}</Text>
          </View>
          <Text style={styles.waitTitle}>{issueText(card.ticket.issueDescription)}</Text>
          {card.kind === 'verification' ? (
            <Tracker
              steps={['Sent', 'Chief verifies', 'Closed']}
              current={1}
              notes={card.ticket.statusChangedAt ? { 0: time(card.ticket.statusChangedAt) } : {}}
            />
          ) : (
            <>
              <Tracker steps={['Asked', 'Chief decides', 'Handed over']} current={1} notes={{ 0: time(card.request.createdAt) }} />
              <View style={styles.reason}>
                <Text style={[type.cap, { fontWeight: '600' }]}>Your reason</Text>
                <Text style={type.body}>{card.request.reason.name}</Text>
                {card.request.note ? <Text style={styles.issue} numberOfLines={2}>{card.request.note}</Text> : null}
              </View>
            </>
          )}
          <View style={styles.cardActions}>
            {card.kind === 'transfer' && details.get(card.ticket.id)?.transferRequest?.canWithdraw !== false ? (
              <Button
                label="Withdraw request"
                tone="line"
                style={{ flex: 1, minHeight: 48 }}
                onPress={() => {
                  setWithdrawing(card);
                  confirm.current?.open();
                }}
              />
            ) : null}
            <Button label="Open" tone="soft" style={{ flex: card.kind === 'transfer' ? 0 : 1, minWidth: 96, minHeight: 48 }} onPress={() => open(card.ticket)} />
          </View>
        </Card>
      ))}
      <ConfirmSheet
        ref={confirm}
        icon={ArrowLeftRight}
        title="Withdraw your request?"
        body={`You keep ${withdrawing?.ticket.vehiclePlate ?? 'the truck'}. The chief won’t see the request.`}
        confirmLabel="Withdraw request"
        onConfirm={() => void withdraw()}
        onCancel={() => confirm.current?.close()}
      />
    </View>
  );
}

function Done({ list, open }: { list: Home['done']; open: (ticket: TicketView) => void }) {
  const groups = useMemo(() => doneGroups(list.tickets), [list.tickets]);
  if (list.loading && list.tickets.length === 0) return <SkeletonRows />;
  if (list.error && list.tickets.length === 0) return <ErrorLine message={list.error} onRetry={() => void list.refresh()} />;
  if (groups.length === 0) return <EmptyState icon={InboxIcon} title="No finished jobs yet" body="Jobs the chief verifies land here." />;
  return (
    <>
      {groups.map((group) => (
        <View key={group.title}>
          <SectionHead title={group.title} count={group.tickets.length} />
          <Card style={styles.inset}>
            {group.tickets.map((ticket, index) => (
              <View key={ticket.id}>
                {index > 0 ? <Divider inset={16} /> : null}
                <DoneRow ticket={ticket} onPress={() => open(ticket)} weekday={group.title === 'This week'} />
              </View>
            ))}
          </Card>
        </View>
      ))}
      {list.loadingMore ? <SkeletonRows count={1} /> : null}
    </>
  );
}

function DoneRow({ ticket, onPress, weekday = false }: { ticket: TicketView; onPress: () => void; weekday?: boolean }) {
  return (
    <Row label={`${ticket.vehiclePlate}, ${doneLine(ticket)}`} onPress={onPress} style={{ alignItems: 'flex-start' }}>
      <View style={styles.rowMiddle}>
        <Plate plate={ticket.vehiclePlate} />
        <Text style={[styles.issue, { color: ui.inkSoft }]} numberOfLines={2}>
          {issueText(ticket.issueDescription)}
        </Text>
        <View style={styles.verified}>
          <CheckCircle2 size={ICON.md} color={ui.ok} strokeWidth={ICON.stroke} />
          <Text style={styles.verifiedText}>{doneLine(ticket)}</Text>
        </View>
      </View>
      {ticket.closedAt ? (
        <Text style={styles.date}>{weekday ? formatWeekday(ticket.closedAt) : formatDay(ticket.closedAt)}</Text>
      ) : null}
    </Row>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  titleBlock: { flex: 1, minWidth: 0 },
  titleText: { color: ui.ink },
  todayTime: { fontSize: 14, fontWeight: '600', color: ui.navy, marginTop: 2 },
  allTitle: { fontSize: 22, fontWeight: '700' },
  content: { paddingBottom: 120 },
  inset: { marginHorizontal: 16 },
  sentBackCard: { borderWidth: 1, borderColor: ui.backRing },
  rowMiddle: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  issue: { fontSize: 14, color: ui.body, marginTop: 2 },
  category: { fontSize: 13, color: ui.muted, marginTop: 2 },
  nextStep: { fontSize: 13, fontWeight: '600', color: ui.navy, marginTop: 2 },
  held: { color: ui.soonFg },
  heldLate: { color: ui.lateFg },
  remark: { fontSize: 14, color: ui.soonFg, marginTop: 4 },
  times: { fontSize: 12, color: ui.soonFg, marginTop: 2, fontWeight: '600' },
  onHold: { fontSize: 12, fontWeight: '600', color: ui.body, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  pending: { fontSize: 12, color: ui.mutedStrong },
  notApplied: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: '#f1c4bf', backgroundColor: '#fef3f2' },
  notAppliedText: { flex: 1, minWidth: 0, color: '#7a1a12', fontSize: 14 },
  cards: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  waitCard: { padding: 16 },
  waitTitle: { fontSize: 15, color: ui.ink, marginTop: 2 },
  reason: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: ui.softPress, gap: 2 },
  cardActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  verifiedText: { fontSize: 13, color: ui.ok, fontWeight: '600', flexShrink: 1 },
  date: { fontSize: 13, color: ui.mutedStrong, fontWeight: '500', paddingTop: 2 },
});
