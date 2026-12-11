import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeftRight, CalendarClock, Camera, Check, ChevronLeft, CirclePause, Clock, Lightbulb, ListChecks, MapPin, MoreHorizontal, Pause, Play, ReceiptText, Undo2, UserRoundCog, UserRoundPlus, X, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmSheet } from '../../components/ConfirmSheet';
import { queueClockPause, queueClockStart } from '../actions';
import { AddPhotoSheet, HistoryTab, InfoTab, PhotosTab } from '../components/ticket/OtherTabs';
import { ExpediteCard } from '../components/ticket/ExpediteCard';
import { HoldCard } from '../components/ticket/HoldCard';
import { ShopJobCard } from '../components/ticket/ShopJobCard';
import { TripsCard } from '../components/ticket/TripsCard';
import { ReassignSheet } from '../components/ticket/ReassignSheet';
import { NotAppliedCard, OfflineStrip, StepsBanner, TransferCard } from '../components/ticket/TicketCards';
import { WorkTab } from '../components/ticket/WorkTab';
import { TicketTransferDecision } from '../components/TransferDecision';
import { useTicket } from '../hooks/useTicket';
import { MultiShotCamera } from '../camera/MultiShotCamera';
import { useTicketPhotos } from '../hooks/useTicketPhotos';
import { markLastWorked } from '../hooks/useWorkingOn';
import { canRespondToExpedite } from '../logic/expedite';
import { tripsVehicleId } from '../logic/trips';
import { UNLOCKED_BANNER } from '../logic/costs';
import { seesLockState } from '../logic/permissions';
import { canPutOnHold, detailHold } from '../logic/hold';
import { knowledgeOn } from '../logic/knownFixes';
import { lateBarActions } from '../logic/chiefActions';
import { moveDoneText, phoneMoves } from '../logic/moves';
import { dueChip, stepProgress } from '../logic/myTickets';
import { photoGroupFor, storedPhotoCounts } from '../logic/photos';
import { staleStepEdits } from '../logic/refused';
import {
  canClockOnTicket,
  forgottenClockOffer,
  formatDuration,
  formatManilaTime,
  hasWaitingTimeChange,
  type ForgottenClockOffer,
} from '../logic/timeLog';
import { blockedText, canEditSteps, menuItems, stepsMode, trackerFor, TRACKER_STEPS, type MenuItem, type SuggestionMark } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { forgottenClockSnoozedUntil, snoozeForgottenClock, useClock } from '../sync/clockStore';
import { effectiveBlock } from '../sync/overlay';
import type { OutboxRow } from '../sync/replayRules';
import type { HoldDetail, TicketDetail, TicketIssue } from '../types';
import { haptic, showNeedsConnection, showQueued, showToast } from '../ui/feedback';
import { Button, Card, DueChip, EmptyState, ErrorLine, IconButton, Plate, PriorityBadge, SkeletonRows, Tracker, UnderlineTabs, UnlockedBadge } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { ticketOpened } from '../events';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, T2e with the H3 header (AC-13 to AC-18, AC-20): a pushed screen
// with no tab bar. The header folds into the top bar on scroll; the bottom bar comes from
// moves[]; Not applied changes list under the header.

type Tab = 'work' | 'photos' | 'info' | 'history';

export type TicketExtras = {
  /** The transfer sheet, the Suggest composer and the Suggest card (task 4). */
  onMenu?: (item: MenuItem, ticket: TicketDetail) => void;
  renderIssueFooter?: (issue: TicketIssue, ticket: TicketDetail) => ReactNode;
  /** The issue's suggestion, waiting to send or sent (AC-23). */
  suggestionOf?: (issueId: string, rows: { waiting: OutboxRow[]; refused: OutboxRow[] }) => SuggestionMark | null;
  onDismissed?: (row: OutboxRow) => void;
  suggestableIssues?: (ticket: TicketDetail) => number;
  /** Takes a move before the screen does (Return and Verify and close open their sheets). */
  onMove?: (to: string, ticket: TicketDetail) => boolean;
  renderSheets?: (ticket: TicketDetail, reload: () => Promise<void>) => ReactNode;
  /** Spec 0049, AC-23: an approver's Confirm and Reject on the hold card. */
  holdActions?: (ticket: TicketDetail, hold: HoldDetail, reload: () => Promise<void>) => { onConfirm?: () => void; onReject?: () => void };
};

export function RepairTicketScreen({ navigation, route, extras = {} }: RepairsScreenProps<'Ticket'> & { extras?: TicketExtras }) {
  const { userId, userEmail, offline, permissions } = useVrmsSession();
  // VRMS spec 0004, AC-31: the Unlocked label and banner only for people who can still change it
  const showLock = seesLockState(permissions);
  const insets = useSafeAreaInsets();
  const { ticketId, from = 'Repairs' } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const clock = useClock(userId);
  const ticket = state.ticket as TicketDetail | null;
  const photos = useTicketPhotos(userId, ticketId, ticket?.workStartedAt ?? null, Boolean(ticket), !offline, state.waiting);
  const [tab, setTab] = useState<Tab>('work');
  const [folded, setFolded] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);
  const [nudgeOffer, setNudgeOffer] = useState<ForgottenClockOffer | null>(null);
  const menu = useRef<SheetHandle>(null);
  const startSheet = useRef<SheetHandle>(null);
  const addSheet = useRef<SheetHandle>(null);
  const reassignSheet = useRef<SheetHandle>(null);
  const nudgeSheet = useRef<SheetHandle>(null);

  useEffect(() => {
    void markLastWorked(ticketId).catch(() => undefined);
    // AC-32: its notifications read at once, from any way in (Inbox, push, list, Dashboard)
    ticketOpened(ticketId);
  }, [ticketId]);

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

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => setFolded(event.nativeEvent.contentOffset.y > 96);

  if (!ticket) {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <TopBar from={from} onBack={() => navigation.goBack()} />
        {state.otherGarage ? (
          <>
            <EmptyState icon={MapPin} title={`This ticket is at ${state.otherGarage}`} body="Ask an Admin if you need it." />
            <View style={{ paddingHorizontal: 16 }}>
              <Button label="Back to Repairs" tone="navy" onPress={() => navigation.goBack()} />
            </View>
          </>
        ) : state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={3} />}
      </View>
    );
  }

  const progress = stepProgress(ticket);
  const tracker = trackerFor(ticket.status);
  // H3: a sent back job shows "Sent back" in amber on the tracker, with the chief's remark
  const sentBack = Boolean(ticket.lastRejection) && ticket.status === 'IN_PROGRESS';
  const mode = stepsMode(ticket);
  // A send still on this phone: the old moves are behind it, so the bar only says it waits
  const sendWaiting = state.waitingMoveTo === 'FOR_VERIFICATION';
  const moves = sendWaiting ? [] : phoneMoves(ticket);
  // QA (offline Start): photos the server already has count, as the cached moves may predate them
  const stored = storedPhotoCounts(photos.before, photos.after);
  // The chief opened the full ticket: the same two decisions as the review
  const deciding = ticket.status === 'FOR_VERIFICATION';
  // A request still on this phone: a second one would only be refused
  const asked = state.waiting.some((row) => row.kind === 'transfer.request');
  // Spec 0049, AC-22: the open hold (or one queued here), Put on hold and Change date
  const hold = detailHold(ticket);
  const holdQueued = state.waiting.some((row) => row.kind === 'hold.start' || row.kind === 'hold.resume');
  const canResume = ticket.status === 'ON_HOLD' && Boolean(hold?.canResume) && state.waitingMoveTo !== 'IN_PROGRESS';
  const items = menuItems({ ...ticket, canRequestTransfer: ticket.canRequestTransfer && !asked }, extras.suggestableIssues?.(ticket) ?? 0, permissions, {
    canHold: canPutOnHold(ticket, userId, permissions) && !state.waitingMoveTo,
    canChangeDate: Boolean(hold?.canChangeDate) && state.waitingMoveTo !== 'IN_PROGRESS',
  });
  // A step edit that lost to someone else's shows on its issue, with Edit steps again (AC-22)
  const onIssue = new Set(ticket.issues.flatMap((issue) => staleStepEdits(state.refused, issue.id)));
  const refused = state.refused.filter((row) => !onIssue.has(row));
  // A late job the chief only oversees: the bar holds Reassign and Move due date
  const late = moves.length === 0 && !deciding && ticket.status !== 'ON_HOLD' ? lateBarActions(ticket, permissions) : null;
  const queuedPhotoRows = [...state.waiting, ...state.refused].filter((row) => row.kind === 'ticket.photo');
  const showClock = canClockOnTicket(ticket, state.waiting, clock);
  const isRunningHere = clock.running?.ticketId === ticket.id;
  const ticketSeconds = clock.perTicketSeconds[ticket.id] ?? ticket.timeLog?.mineSeconds ?? 0;
  const timeWaiting = hasWaitingTimeChange(state.waiting);

  const startClockHere = async (options?: { at?: Date; backdated?: boolean; tappedAt?: Date }) => {
    haptic.tick();
    const { switchedPlate } = await queueClockStart(userId, ticket.id, {
      ...options,
      running: clock.running,
    });
    if (switchedPlate) showToast(`Paused ${switchedPlate}`);
  };

  const pauseClockHere = async () => {
    if (!clock.running || clock.running.ticketId !== ticket.id) return;
    haptic.tick();
    await queueClockPause(userId, ticket.id, clock.running.entryId);
  };

  const runMove = async (to: string) => {
    setBarError(null);
    const result = await state.move({ status: to, lastUpdatedAt: ticket.updatedAt });
    if (result.ok) {
      haptic.success();
      if (result.waiting) showQueued();
      else {
        const done = moveDoneText(ticket.status, to);
        showToast(done.title, { description: done.sub });
      }
    } else {
      haptic.warning();
      setBarError(result.message);
    }
  };

  /** AC-10 and AC-22: Resume, through the hold route; an assigned mechanic's clock starts at once. */
  const resume = async () => {
    setBarError(null);
    const result = await state.move({ lastUpdatedAt: ticket.updatedAt }, 'hold.resume');
    if (result.ok) {
      haptic.success();
      if (result.waiting) showQueued();
      else showToast(moveDoneText('ON_HOLD', 'IN_PROGRESS').title);
    } else {
      haptic.warning();
      setBarError(result.message);
    }
  };

  const chiefAction = (item: 'reassign' | 'moveDue') => {
    if (offline) return showNeedsConnection();
    if (item === 'reassign') reassignSheet.current?.open();
    else navigation.navigate('DueDateForm', { ticketId });
  };

  const pick = (item: MenuItem) => {
    menu.current?.close();
    if (item === 'editSteps') navigation.navigate('EditSteps', { ticketId, issueId: ticket.issues[0]?.id ?? '' });
    else if (item === 'reassign' || item === 'moveDue') chiefAction(item);
    else if (item === 'addMechanics') chiefAction('reassign');
    else if (item === 'costs') {
      if (offline) showNeedsConnection();
      else navigation.navigate('CostsForm', { ticketId });
    }
    else if (item === 'hold') navigation.navigate('HoldForm', { ticketId });
    else if (item === 'holdDate') navigation.navigate('HoldDateForm', { ticketId });
    else extras.onMenu?.(item, ticket);
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <TopBar
        from={from}
        onBack={() => navigation.goBack()}
        onMore={items.length > 0 ? () => menu.current?.open() : undefined}
        folded={folded ? { plate: ticket.vehiclePlate, count: `${progress.ticked}/${progress.total}` } : null}
      />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} stickyHeaderIndices={[1]} contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={styles.headerWrap}>
          <Card style={styles.header}>
            <View style={styles.headerTop}>
              <Plate plate={ticket.vehiclePlate} size={24} />
              <PriorityBadge priority={ticket.priority} />
              {ticket.isUnlocked && showLock ? <UnlockedBadge /> : null}
              <View style={{ flex: 1 }} />
              <DueChip chip={dueChip(ticket)} />
            </View>
            <Text style={styles.truck}>
              {[ticket.vehicleModel, ticket.garageLocation].filter(Boolean).join(' · ')}
            </Text>
            {tracker.kind === 'path' ? (
              <Tracker
                steps={TRACKER_STEPS}
                current={tracker.current}
                notes={tracker.current === 1 ? { 1: `${progress.ticked}/${progress.total} steps` } : {}}
                nowLabel={sentBack ? 'Sent back' : undefined}
                warn={sentBack}
              />
            ) : (
              <Text style={styles.offPath}>{tracker.label}</Text>
            )}
            {sentBack && ticket.lastRejection ? (
              <View style={styles.remark}>
                <Text style={styles.remarkTitle}>Sent back by {ticket.lastRejection.byName}</Text>
                <Text style={styles.remarkText}>“{ticket.lastRejection.remarks}”</Text>
              </View>
            ) : null}
            {ticket.isUnlocked && showLock ? (
              <View style={styles.remark} accessibilityRole="text">
                <Text style={styles.unlockedText}>{UNLOCKED_BANNER}</Text>
              </View>
            ) : null}
            {showClock ? (
              <View style={styles.clockRow}>
                <Clock size={ICON.md} color={isRunningHere ? ui.navy : ui.muted} strokeWidth={ICON.stroke} />
                <View style={styles.clockInfo}>
                  <Text style={styles.clockDuration}>
                    {isRunningHere || ticketSeconds > 0 ? formatDuration(ticketSeconds) : 'Clock off'}
                  </Text>
                  {isRunningHere && clock.running ? (
                    <Text style={styles.clockMeta}>Running since {formatManilaTime(clock.running.startedAt)}</Text>
                  ) : null}
                  {timeWaiting ? <Text style={styles.clockWaiting}>Waiting to send</Text> : null}
                </View>
                {isRunningHere ? (
                  <Pressable
                    onPress={() => void pauseClockHere()}
                    accessibilityRole="button"
                    accessibilityLabel={`Pause clock on ${ticket.vehiclePlate}`}
                    style={({ pressed }) => [styles.clockBtn, styles.clockPauseBtn, pressed && { transform: [{ scale: 0.96 }] }]}
                  >
                    <Pause size={ICON.md} color={ui.navyDeep} strokeWidth={ICON.stroke} />
                    <Text style={styles.clockPauseText}>Pause</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => void startClockHere()}
                    accessibilityRole="button"
                    accessibilityLabel={`Start clock on ${ticket.vehiclePlate}`}
                    style={({ pressed }) => [styles.clockBtn, styles.clockStartBtn, pressed && { transform: [{ scale: 0.96 }] }]}
                  >
                    <Play size={ICON.md} color="#ffffff" strokeWidth={ICON.stroke} />
                    <Text style={styles.clockStartText}>Start</Text>
                  </Pressable>
                )}
              </View>
            ) : null}
          </Card>
          {hold ? <HoldCard hold={hold} waiting={holdQueued} {...(offline ? {} : extras.holdActions?.(ticket, hold, state.reload))} /> : null}
          <TripsCard vehicleId={tripsVehicleId(ticket)} dueAt={ticket.dueAt} offline={offline} />
          <ExpediteCard
            ticket={ticket}
            userId={userId}
            offline={offline}
            canRespond={canRespondToExpedite(permissions)}
            onDecline={(request) => navigation.navigate('DeclineExpediteForm', { ticketId, requestId: request.id, jobOrderNumber: request.jobOrderNumber, plate: ticket.vehiclePlate })}
            onDone={() => void state.reload()}
          />
          <ShopJobCard
            ticket={ticket}
            userId={userId}
            offline={offline}
            onReturn={() => navigation.navigate('ReturnShopJobForm', { ticketId, plate: ticket.vehiclePlate })}
            onDone={() => void state.reload()}
          />
          <TicketTransferDecision
            ticket={ticket}
            offline={offline}
            onDecline={(request) => navigation.navigate('RejectTransferForm', { requestId: request.id, plate: ticket.vehiclePlate, requesterName: request.requester.name, ticketId })}
            onDecided={() => void state.reload()}
          />
          {offline ? <OfflineStrip waiting={state.waiting.length} /> : null}
          {refused.length > 0 ? (
            <NotAppliedCard ticket={ticket} rows={refused} onRetry={(row) => void state.retry(row)} onDismiss={(row) => {
                void state.dismiss(row);
                extras.onDismissed?.(row);
              }}
            />
          ) : null}
          <TransferCard ticket={ticket} userId={userId} waiting={state.waiting} offline={offline} />
        </View>
        <UnderlineTabs
          tabs={[
            { key: 'work', label: 'Work', count: progress.total > 0 ? `${progress.ticked}/${progress.total}` : undefined },
            { key: 'photos', label: 'Photos', count: photos.before.length + photos.after.length + queuedPhotoRows.length },
            { key: 'info', label: 'Info' },
            { key: 'history', label: 'History' },
          ]}
          current={tab}
          onChange={setTab}
        />
        {tab === 'work' ? (
          <WorkTab
            ticket={ticket}
            mode={mode}
            guides={knowledgeOn(permissions)}
            onGuide={(issue) =>
              issue.knowledgeEntry
                ? navigation.navigate('KnownFix', { entryId: issue.knowledgeEntry.id, ticketId, issueId: issue.id })
                : navigation.navigate('KnownFixes', { ticketId, issueId: issue.id })
            }
            canEdit={canEditSteps(ticket)}
            onTick={(issueId, stepId, checked) => {
              void markLastWorked(ticketId).catch(() => undefined);
              // AC-18: check forgotten clock BEFORE saving the new tick so the tap itself isn't counted
              const offer = checked
                ? forgottenClockOffer({
                    ticket,
                    clock,
                    waitingRows: state.waiting,
                    now: new Date(),
                    justTickedStepId: stepId,
                    myUserId: userId,
                    myEmail: userEmail,
                    snoozedUntilMs: forgottenClockSnoozedUntil(ticketId),
                  })
                : null;
              // The tick itself is saved at once, whatever they choose
              void state.toggleStep(issueId, stepId, checked);
              if (offer) {
                setNudgeOffer(offer);
                nudgeSheet.current?.open();
              }
            }}
            onEditSteps={(issueId) => navigation.navigate('EditSteps', { ticketId, issueId })}
            renderIssueTop={(issue) => (
              <StepsBanner
                issueId={issue.id}
                waiting={state.waiting}
                refused={state.refused}
                offline={offline}
                onEditAgain={canEditSteps(ticket) ? () => navigation.navigate('EditSteps', { ticketId, issueId: issue.id }) : undefined}
                onDismiss={(rows) => rows.forEach((row) => void state.dismiss(row))}
              />
            )}
            suggestionOf={(issueId) => extras.suggestionOf?.(issueId, state) ?? null}
            renderIssueFooter={extras.renderIssueFooter ? (issue) => extras.renderIssueFooter!(issue, ticket) : undefined}
          />
        ) : null}
        {tab === 'photos' ? <PhotosTab userId={userId} ticket={ticket} photos={photos} queueRows={queuedPhotoRows} offline={offline} addSheet={addSheet} /> : null}
        {tab === 'info' ? <InfoTab ticket={ticket} /> : null}
        {tab === 'history' ? <HistoryTab ticket={ticket} userId={userId} offline={offline} /> : null}
      </ScrollView>
      {moves.length > 0 ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          {barError ? <Text style={styles.barError}>{barError}</Text> : null}
          {deciding && offline ? <Text style={styles.barNote}>Decisions need a connection</Text> : null}
          {moves.map((move) => {
            const blocked = effectiveBlock(move, state.waiting, stored);
            if (blocked === 'beforePhoto' && photos.canAdd) return null;
            const text = blockedText(blocked);
            return text ? (
              <Text key={`${move.to}-note`} style={styles.barNote}>
                {text}
              </Text>
            ) : null;
          })}
          <View style={styles.barRow}>
            {ticket.status === 'IN_PROGRESS' && photos.canAdd ? (
              <Pressable style={styles.camera} onPress={() => addSheet.current?.open()} accessibilityRole="button" accessibilityLabel="Add an After photo">
                <Camera size={ICON.lg} color={ui.navy} />
              </Pressable>
            ) : null}
            {(deciding ? chiefBarOrder(moves) : moves).map((move) => {
              const reason = effectiveBlock(move, state.waiting, stored);
              // The one thing in the way is a photo: the button takes it instead of going grey
              if (reason === 'beforePhoto' && photos.canAdd) {
                return <Button key={move.to} label="Take a Before photo" icon={Camera} style={{ flex: 1 }} onPress={() => void photos.add('camera')} />;
              }
              const blocked = Boolean(reason) || Boolean(state.waitingMoveTo) || state.moving || (deciding && offline);
              const label = deciding
                ? move.to === 'CLOSED'
                  ? 'Verify and close'
                  : 'Return'
                : move.to === 'FOR_VERIFICATION' && ticket.lastRejection
                  ? 'Send for verification again'
                  : move.label;
              return (
                <Button
                  key={move.to}
                  label={label}
                  icon={move.to === 'CLOSED' ? Check : deciding ? Undo2 : ticket.status === 'ASSIGNED' ? Play : undefined}
                  tone={deciding && move.to === 'IN_PROGRESS' ? 'line' : 'navy'}
                  disabled={blocked}
                  style={deciding && move.to === 'IN_PROGRESS' && moves.length > 1 ? { minWidth: 112 } : { flex: 1 }}
                  onPress={() => {
                    if (extras.onMove?.(move.to, ticket)) return;
                    if (move.to === 'IN_PROGRESS' && ticket.status === 'ASSIGNED') startSheet.current?.open();
                    else if (move.to === 'FOR_VERIFICATION') navigation.navigate('SendFlow', { ticketId });
                    else void runMove(move.to);
                  }}
                />
              );
            })}
          </View>
        </View>
      ) : null}
      {moves.length === 0 && canResume ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          {barError ? <Text style={styles.barError}>{barError}</Text> : null}
          <View style={styles.barRow}>
            <Button label="Resume" icon={Play} disabled={state.moving} style={{ flex: 1 }} onPress={() => void resume()} />
          </View>
        </View>
      ) : null}
      {moves.length === 0 && deciding ? (
        <View style={[styles.bar, styles.withChief, { paddingBottom: insets.bottom + 12 }]}>
          <Check size={ICON.md} color={ui.ok} strokeWidth={ICON.stroke} />
          <Text style={styles.withChiefText}>
            <Text style={{ fontWeight: '600' }}>{sendWaiting ? 'Waiting to send.' : 'With the chief.'}</Text> {sendWaiting ? 'It goes to the chief when you’re back.' : 'Your phone tells you when it’s checked.'}
          </Text>
        </View>
      ) : null}
      {late ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          {offline ? <Text style={styles.barNote}>Decisions need a connection</Text> : null}
          <View style={styles.barRow}>
            {late.reassign ? <Button label="Reassign" icon={UserRoundCog} tone={late.moveDue ? 'line' : 'navy'} disabled={offline} style={{ flex: 1 }} onPress={() => chiefAction('reassign')} /> : null}
            {late.moveDue ? <Button label="Move due date" icon={CalendarClock} disabled={offline} style={{ flex: 1 }} onPress={() => chiefAction('moveDue')} /> : null}
          </View>
        </View>
      ) : null}
      {extras.renderSheets?.(ticket, state.reload)}
      {chiefCan(items) ? <ReassignSheet sheetRef={reassignSheet} ticket={ticket} userId={userId} offline={offline} addOnly={items.includes('addMechanics')} onDone={() => void state.reload()} /> : null}
      <Sheet ref={menu}>
        <View style={styles.menuHead}>
          <Text style={styles.menuPlate}>{ticket.vehiclePlate}</Text>
          <Text style={styles.menuNumber}>
            {ticket.repairNumber}
          </Text>
          <Pressable onPress={() => menu.current?.close()} style={styles.menuClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={6}>
            <X size={ICON.md} color={ui.inkSoft} strokeWidth={ICON.stroke} />
          </Pressable>
        </View>
        <View>
          {items.map((item) => {
            const { label, hint, Icon } = MENU[item];
            return (
              <Pressable
                key={item}
                onPress={() => pick(item)}
                style={({ pressed }) => [styles.menuRow, pressed && { backgroundColor: ui.softPress }]}
                accessibilityRole="button"
                accessibilityHint={hint}
              >
                <View style={styles.menuIcon}>
                  <Icon size={ICON.lg} color={ui.navy} strokeWidth={ICON.stroke} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.menuLabel} maxFontSizeMultiplier={1.3}>
                    {label}
                  </Text>
                  <Text style={styles.menuHint} maxFontSizeMultiplier={1.3}>
                    {hint}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </Sheet>
      <ConfirmSheet
        ref={startSheet}
        icon={Play}
        title={`Start work on ${ticket.vehiclePlate}?`}
        body="Steps unlock, and photos from now on count as After. The chief sees it In progress."
        confirmLabel="Start work"
        busy={state.moving}
        onConfirm={() => {
          startSheet.current?.close();
          void runMove('IN_PROGRESS');
        }}
        onCancel={() => startSheet.current?.close()}
      />
      <MultiShotCamera {...photos.capture} />
      <AddPhotoSheet
        sheetRef={addSheet}
        group={photoGroupFor(ticket.workStartedAt)}
        onPick={(source) => {
          addSheet.current?.close();
          void photos.add(source);
        }}
      />
      <Sheet ref={nudgeSheet} title={nudgeOffer?.title}>
        {nudgeOffer?.kind === 'backdate' ? (
          <View style={styles.nudgeChoices}>
            <Button
              label={`From ${nudgeOffer.timeText}`}
              icon={Play}
              tone="navy"
              onPress={() => {
                nudgeSheet.current?.close();
                void startClockHere({ at: new Date(nudgeOffer.fromIso), backdated: true, tappedAt: new Date() });
              }}
            />
            <Button
              label="From now"
              tone="soft"
              onPress={() => {
                nudgeSheet.current?.close();
                void startClockHere();
              }}
            />
            <Button
              label="Not now"
              tone="line"
              onPress={() => {
                nudgeSheet.current?.close();
                snoozeForgottenClock(ticket.id);
              }}
            />
          </View>
        ) : nudgeOffer?.kind === 'now_only' ? (
          <View style={styles.nudgeChoices}>
            <Button
              label="Start now"
              icon={Play}
              tone="navy"
              onPress={() => {
                nudgeSheet.current?.close();
                void startClockHere();
              }}
            />
            <Button
              label="Not now"
              tone="line"
              onPress={() => {
                nudgeSheet.current?.close();
                snoozeForgottenClock(ticket.id);
              }}
            />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

/** AC-13: the "…" menu as an action sheet, an icon and a one line hint per action (T2e). */
const MENU: Record<MenuItem, { label: string; hint: string; Icon: LucideIcon }> = {
  transfer: { label: 'Ask for a transfer', hint: 'Hand this truck to another mechanic', Icon: ArrowLeftRight },
  hold: { label: 'Put on hold', hint: 'Waiting for parts, an approval or a tool', Icon: CirclePause },
  holdDate: { label: 'Change date', hint: 'When work can go on, with a reason', Icon: CalendarClock },
  editSteps: { label: 'Edit steps', hint: 'Add, reword or reorder the checklist', Icon: ListChecks },
  suggest: { label: 'Suggest a guide', hint: 'Save what worked for the next mechanic', Icon: Lightbulb },
  reassign: { label: 'Who’s on this job', hint: 'Add a helper or swap someone', Icon: UserRoundCog },
  addMechanics: { label: 'Add a mechanic', hint: 'Add someone to this job', Icon: UserRoundPlus },
  moveDue: { label: 'Move due date', hint: 'Set a new date, with a reason', Icon: CalendarClock },
  costs: { label: 'Costs and parts', hint: 'Parts, prices and labour', Icon: ReceiptText },
};

function chiefCan(items: MenuItem[]): boolean {
  return items.includes('reassign') || items.includes('addMechanics');
}

function TopBar({ from, onBack, onMore, folded = null }: { from: string; onBack: () => void; onMore?: () => void; folded?: { plate: string; count: string } | null }) {
  return (
    <View style={[styles.topbar, folded && styles.topbarFolded]}>
      <Pressable onPress={onBack} style={styles.back} accessibilityRole="button" accessibilityLabel={`Back to ${from}`}>
        <ChevronLeft size={ICON.lg} color={ui.navy} />
        <Text style={styles.backText}>{from}</Text>
      </Pressable>
      {folded ? (
        <View style={styles.foldTitle} pointerEvents="none">
          <Plate plate={folded.plate} size={16} />
          <Text style={styles.foldCount}>{folded.count}</Text>
        </View>
      ) : (
        <View style={{ flex: 1 }} />
      )}
      {onMore ? <IconButton icon={MoreHorizontal} label="More" tone="plain" onPress={onMore} /> : null}
    </View>
  );
}

/** The chief's bar reads like the quick review: Return on the left, Verify and close (primary) on the right. */
function chiefBarOrder<M extends { to: string }>(moves: M[]): M[] {
  return [...moves].sort((a, b) => Number(a.to === 'CLOSED') - Number(b.to === 'CLOSED'));
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  topbar: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 8, backgroundColor: ui.page },
  topbarFolded: { backgroundColor: ui.card, borderBottomWidth: 1, borderBottomColor: ui.chip },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: '600', fontSize: 16 },
  foldTitle: { flex: 1, minWidth: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  foldCount: { fontFamily: 'monospace', fontSize: 13, fontWeight: '600', color: ui.muted },
  headerWrap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14, gap: 10 },
  header: { paddingTop: 14, paddingHorizontal: 14, paddingBottom: 12 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  truck: { fontSize: 14, color: ui.body, marginTop: 4 },
  withChief: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  withChiefText: { flex: 1, fontSize: 15, color: ui.inkSoft },
  offPath: { marginTop: 12, alignSelf: 'flex-start', fontSize: 13, fontWeight: '700', color: ui.body, backgroundColor: ui.soft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  remark: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: '#fff8e1', borderWidth: 1, borderColor: ui.backRing },
  remarkTitle: { fontSize: 13, fontWeight: '600', color: ui.soonFg },
  remarkText: { fontSize: 15, color: '#5c3800', marginTop: 2, lineHeight: 21 },
  unlockedText: { fontSize: 14, color: '#5c3800', lineHeight: 20 },
  clockRow: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ui.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  clockInfo: { flex: 1, minWidth: 0, gap: 1 },
  clockDuration: { fontFamily: 'monospace', fontSize: 16, fontWeight: '700', color: ui.ink },
  clockMeta: { fontSize: 13, color: ui.muted },
  clockWaiting: { fontSize: 12, color: ui.mutedStrong },
  clockBtn: {
    minHeight: TOUCH,
    minWidth: 96,
    paddingHorizontal: 16,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  clockStartBtn: { backgroundColor: ui.navy },
  clockStartText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  clockPauseBtn: { backgroundColor: ui.gold },
  clockPauseText: { color: ui.navyDeep, fontWeight: '700', fontSize: 15 },
  nudgeChoices: { gap: 10, marginTop: 4 },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 8 },
  barRow: { flexDirection: 'row', gap: 10 },
  barNote: { fontSize: 14, color: ui.body },
  barError: { fontSize: 14, color: ui.lateFg, fontWeight: '600' },
  camera: { width: 56, minHeight: 52, borderRadius: 16, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  menuHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: -6, paddingBottom: 4 },
  menuPlate: { ...type.plate, fontSize: 17 },
  menuNumber: { flex: 1, minWidth: 0, fontFamily: 'monospace', fontSize: 12, color: ui.muted },
  menuClose: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, backgroundColor: ui.page, alignItems: 'center', justifyContent: 'center' },
  menuRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: -12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  menuIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  menuLabel: { fontSize: 16, fontWeight: '600', color: ui.ink },
  menuHint: { fontSize: 13, fontWeight: '500', color: ui.muted, marginTop: 1 },
});
