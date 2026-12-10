import { useFocusEffect } from '@react-navigation/native';
import { AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, CloudOff, Flag, History, Lightbulb, MessageSquare, ShieldAlert } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmSheet } from '../../components/ConfirmSheet';
import { queueNotFollowed } from '../actions';
import { isOfflineError } from '../api/client';
import { fetchKnowledgeEntry, linkKnownFix } from '../api/endpoints';
import { useTicket } from '../hooks/useTicket';
import { appliesTo, canFlag, canSayWhy, canUseFix, fixMeta, headlineText, knowledgeOn, madeForTruck, NOT_FOLLOWED_REASONS, partText, saidReason, type SaidWhy } from '../logic/knownFixes';
import { changedStepsLine } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { readKnowledgeEntry, readMeta, saveDetail } from '../repositories/ticketCache';
import { allWaitingRows, notAppliedRows } from '../repositories/outbox';
import { useVrmsSession } from '../session';
import { onOutboxChange } from '../sync/engine';
import type { FeedbackPayload, FixReason, OutboxRow } from '../sync/replayRules';
import type { KnowledgeEntryDetail, TicketDetail, TicketIssue } from '../types';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { Button, EmptyState, IconButton, Plate, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0044 AC-46 and AC-47: one guide, read only. The saved copy shows at once (and offline,
// "As of {time}"); the server's replaces it. Editing stays on the web.
// Spec 0042: the issue's AI notes and the To review entry get their place on this screen.

type Props = RepairsScreenProps<'KnownFix'>;
type Context = { ticket: TicketDetail; issue: TicketIssue; reload: () => Promise<unknown> };

export function KnownFixScreen(props: Props) {
  const { ticketId } = props.route.params;
  return ticketId ? <FixOnTicket {...props} ticketId={ticketId} /> : <FixView {...props} context={null} />;
}

function FixOnTicket({ ticketId, ...props }: Props & { ticketId: string }) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.hasDetail ? (state.ticket as TicketDetail | null) : null;
  const issue = ticket?.issues.find((one) => one.id === props.route.params.issueId);
  return <FixView {...props} context={ticket && issue ? { ticket, issue, reload: state.reload } : null} />;
}

/** This guide's feedback still on the phone, or refused. */
function useFixRows(userId: string, entryId: string) {
  const [rows, setRows] = useState<OutboxRow[]>([]);
  useEffect(() => {
    const read = () =>
      void Promise.all([allWaitingRows(userId), notAppliedRows(userId)])
        .then(([waiting, refused]) =>
          setRows([...waiting, ...refused].filter((row) => row.kind.startsWith('knowledge.') && (JSON.parse(row.payload) as FeedbackPayload).entryId === entryId)),
        )
        .catch(() => undefined);
    read();
    return onOutboxChange(read);
  }, [entryId, userId]);
  return rows;
}

function FixView({ navigation, route, context }: Props & { context: Context | null }) {
  const { userId, offline, permissions } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { entryId, ticketId, issueId } = route.params;
  const [entry, setEntry] = useState<KnowledgeEntryDetail | null>(null);
  /** When the shown copy was fetched, while it is the saved one. */
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [problem, setProblem] = useState<'gone' | 'offline' | 'failed' | null>(null);
  const [said, setSaid] = useState<FixReason | null>(null);
  const [linking, setLinking] = useState(false);
  const [suggested, setSuggested] = useState(false);
  const rows = useFixRows(userId, entryId);
  const why = useRef<SheetHandle>(null);
  const replace = useRef<SheetHandle>(null);

  const load = useCallback(async () => {
    setProblem(null);
    const cached = await readKnowledgeEntry(userId, entryId).catch(() => null);
    if (cached) {
      setEntry(cached.entry);
      setSavedAt(cached.fetchedAt);
    }
    if (offline) {
      if (!cached) setProblem('offline');
      return;
    }
    try {
      const fresh = await fetchKnowledgeEntry(userId, entryId);
      if (fresh) {
        setEntry(fresh);
        setSavedAt(null);
      } else setProblem('gone');
    } catch (error) {
      if (!cached) setProblem(isOfflineError(error) ? 'offline' : 'failed');
    }
  }, [entryId, offline, userId]);

  // Coming back from the Flag form shows the strip the flag raised
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const issue = context?.issue;
  useEffect(() => {
    if (!issueId) return;
    void readMeta<SaidWhy>('vrms_not_followed')
      .then((all) => setSaid(saidReason(all, { id: issueId, knowledgeEntry: { id: entryId } })))
      .catch(() => undefined);
  }, [entryId, issueId, rows]);

  useFocusEffect(
    useCallback(() => {
      if (!issueId) return;
      void Promise.all([readMeta<Record<string, unknown>>('vrms_suggestions_local'), allWaitingRows(userId)])
        .then(([sent, waiting]) =>
          setSuggested(Boolean(sent?.[issueId]) || waiting.some((row) => row.kind === 'knowledge.suggestion' && (JSON.parse(row.payload) as { repairIssueId: string }).repairIssueId === issueId)),
        )
        .catch(() => undefined);
    }, [issueId, userId]),
  );

  // The server lists Active guides only; an editor still gets the others by id
  const gone = problem === 'gone' || (entry !== null && entry.status !== 'ACTIVE');
  const shown = knowledgeOn(permissions) && !gone ? entry : null;
  const use = shown && context && canUseFix(context.ticket, context.issue, entryId, permissions);
  const sayWhy = shown && context && canSayWhy(context.ticket, context.issue, entryId, permissions);
  const mayFlag = Boolean(shown) && canFlag(permissions);
  const linked = issue?.knowledgeEntry?.id === entryId;

  const link = async () => {
    if (!context) return;
    replace.current?.close();
    setLinking(true);
    try {
      const updated = await linkKnownFix(context.ticket.id, context.issue.id, entryId, context.ticket.updatedAt);
      await saveDetail(userId, updated);
      haptic.success();
      showToast('Guide linked', { description: 'Its steps are on the ticket' });
      navigation.popTo('Ticket', { ticketId: context.ticket.id });
    } catch (error) {
      haptic.warning();
      const message = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
      showToast(typeof message === 'string' ? message : 'Couldn’t link the guide. Try again.', { kind: 'err' });
      await context.reload();
    } finally {
      setLinking(false);
    }
  };

  const sendWhy = async (reason: FixReason) => {
    why.current?.close();
    if (reason === 'OTHER') return navigation.navigate('FixFlagForm', { entryId, kind: 'NOT_FOLLOWED', ticketId, issueId });
    await queueNotFollowed(userId, ticketId!, { entryId, issueId: issueId!, kind: 'NOT_FOLLOWED', reason });
    haptic.success();
    if (offline) showQueued();
    else showToast('Reason sent');
  };

  const applies = shown ? appliesTo(shown) : null;
  const repeat = shown && context ? shown.repeatVehicles.find((row) => row.plate === context.ticket.vehiclePlate) : null;
  const added = linked ? issue!.steps.filter((step) => step.origin === 'ADDED') : [];
  const changed = linked ? changedStepsLine(issue!) : null;
  const waiting = rows.filter((row) => row.state !== 'not_applied');
  const refused = rows.filter((row) => row.state === 'not_applied');
  const saidName = NOT_FOLLOWED_REASONS.find((one) => one.id === said)?.name;

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Back" tone="plain" onPress={() => navigation.goBack()} />
        <Text style={styles.cap}>Guide</Text>
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}>
        {gone ? <EmptyState icon={BookOpen} title="This guide isn’t available" body="It was turned off or removed. Your steps stay as they are." /> : null}
        {!gone && !entry && problem === 'offline' ? <EmptyState icon={CloudOff} title="Needs a connection" body="This guide isn’t saved on this phone." /> : null}
        {!gone && !entry && problem === 'failed' ? <EmptyState icon={BookOpen} title="Couldn’t load the guide" body="Go back and try again." /> : null}
        {!gone && !entry && !problem ? <SkeletonRows count={4} /> : null}
        {shown && applies ? (
          <>
            <View style={{ gap: 3 }}>
              <Text style={styles.name} accessibilityRole="header">
                {shown.name}
              </Text>
              <Text style={type.cap}>{fixMeta(shown)}</Text>
              <Text style={[styles.headline, shown.headline?.percent == null && { color: ui.muted, fontWeight: '400' }]}>{headlineText(shown.headline?.percent)}</Text>
              {savedAt && offline ? <Text style={type.cap}>As of {asOf(savedAt)}</Text> : null}
              {context && madeForTruck(shown, context.ticket.vehicleId) ? <Text style={styles.made}>Made for this truck</Text> : null}
            </View>
            {shown.openUnsafe ? (
              <Callout icon={ShieldAlert} bg={ui.lateBg} fg={ui.lateFg} title={`Flagged unsafe on ${day(shown.openUnsafe.flaggedAt)}: under review`} body={shown.openUnsafe.note} />
            ) : null}
            {shown.safetyNotes ? <Callout icon={AlertTriangle} bg={ui.soonBg} fg={ui.soonFg} title="Safety" body={shown.safetyNotes} /> : null}
            {repeat ? (
              <Callout
                icon={History}
                bg={ui.lateBg}
                fg={ui.lateFg}
                title="Came back on this truck"
                body={`${context!.ticket.vehiclePlate} had this ${repeat.count} ${repeat.count === 1 ? 'time' : 'times'}. Look past the usual cause.`}
              />
            ) : null}
            <Block title="Fix steps">
              {changed ? <Text style={type.cap}>Your list started from these. {changed}.</Text> : null}
              {shown.steps.map((step) => (
                <Step key={step.position} mark={String(step.position)} text={step.text} />
              ))}
              {added.map((step) => (
                <Step key={step.id} mark="+" text={step.text} note="Added on this job. It isn’t in the guide." />
              ))}
            </Block>
            {shown.parts.length > 0 ? (
              <Block title="Parts">
                {shown.parts.map((part) => (
                  <View key={part.position} style={styles.part}>
                    <Text style={[type.body, { flex: 1 }]}>{partText(part)}</Text>
                    {part.partNumber ? <Text style={styles.number}>{part.partNumber}</Text> : null}
                  </View>
                ))}
              </Block>
            ) : null}
            {shown.symptoms ? (
              <Block title="What you see">
                <Text style={styles.prose}>{shown.symptoms}</Text>
              </Block>
            ) : null}
            <Block title="Applies to">
              <View style={styles.applies}>
                {applies.all ? <Text style={type.body}>All trucks</Text> : null}
                {applies.models ? <Text style={type.body}>{applies.models}</Text> : null}
                {applies.plates.map((plate) => (
                  <View key={plate} style={styles.plate}>
                    <Plate plate={plate} size={13} />
                  </View>
                ))}
              </View>
            </Block>
          </>
        ) : null}
        {waiting.length > 0 ? (
          <View style={styles.line}>
            <CloudOff size={15} color={ui.body} />
            <Text style={styles.lineText}>Waiting to send</Text>
          </View>
        ) : null}
        {refused.map((row) => (
          <Text key={row.id} style={[styles.lineText, { color: ui.lateFg }]}>
            Not applied: {row.last_error}
          </Text>
        ))}
        {use ? (
          <Button label={offline ? 'Needs a connection' : linking ? 'Linking…' : 'Use this guide'} disabled={offline || linking} onPress={() => (issue!.steps.length ? replace.current?.open() : void link())} />
        ) : null}
        {sayWhy ? (
          saidName ? (
            <Action icon={CheckCircle2} label={`Not followed: ${saidName.toLowerCase()}`} onPress={() => why.current?.open()} />
          ) : (
            <Action icon={MessageSquare} label="Didn’t follow it? Say why" onPress={() => why.current?.open()} />
          )
        ) : null}
        {mayFlag ? <Action icon={Flag} label="Flag" onPress={() => navigation.navigate('FixFlagForm', { entryId, kind: 'FLAG', ticketId, issueId })} /> : null}
        {mayFlag && linked && suggested ? <Text style={styles.lineText}>You suggested a change</Text> : null}
        {mayFlag && linked && ticketId && !suggested && !issue?.knowledgeHint?.suggestionOpen ? <Action icon={Lightbulb} label="Suggest a change" onPress={() => navigation.navigate('SuggestFixForm', { ticketId, issueId: issueId! })} /> : null}
      </ScrollView>
      <Sheet ref={why} title="Why not?">
        {NOT_FOLLOWED_REASONS.map((reason) => (
          <Pressable key={reason.id} onPress={() => void sendWhy(reason.id)} style={styles.choice} accessibilityRole="button" accessibilityState={{ selected: said === reason.id }}>
            <Text style={type.body}>{reason.name}</Text>
          </Pressable>
        ))}
      </Sheet>
      <ConfirmSheet
        ref={replace}
        icon={BookOpen}
        title="Replace the steps?"
        body="This issue’s checklist is replaced by this guide’s steps. Ticked steps are cleared."
        confirmLabel="Use this guide"
        onConfirm={() => void link()}
        onCancel={() => replace.current?.close()}
      />
    </View>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const asOf = (iso: string) => `${day(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

function Callout({ icon: Icon, bg, fg, title, body }: { icon: typeof Flag; bg: string; fg: string; title: string; body?: string | null }) {
  return (
    <View style={[styles.callout, { backgroundColor: bg }]} accessibilityRole="alert">
      <Icon size={18} color={fg} strokeWidth={2.2} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.calloutTitle, { color: fg }]}>{title}</Text>
        {body ? <Text style={styles.calloutText}>{body}</Text> : null}
      </View>
    </View>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Step({ mark, text, note }: { mark: string; text: string; note?: string }) {
  return (
    <View style={styles.step}>
      <Text style={styles.mark} maxFontSizeMultiplier={1.2}>
        {mark}
      </Text>
      <View style={{ flex: 1, minWidth: 0, paddingTop: 3 }}>
        <Text style={type.body}>{text}</Text>
        {note ? <Text style={type.cap}>{note}</Text> : null}
      </View>
    </View>
  );
}

function Action({ icon: Icon, label, onPress }: { icon: typeof Flag; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.action} accessibilityRole="button">
      <Icon size={16} color={ui.navy} strokeWidth={2.2} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4 },
  cap: { fontSize: 15, fontWeight: '600', color: ui.mutedStrong },
  body: { paddingHorizontal: 16, gap: 12 },
  name: { fontSize: 21, fontWeight: '700', lineHeight: 27, color: ui.ink },
  headline: { fontSize: 14, fontWeight: '700', color: ui.ok },
  made: { fontSize: 13, fontWeight: '600', color: ui.navy },
  callout: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  calloutTitle: { fontSize: 14, fontWeight: '700' },
  calloutText: { fontSize: 14, lineHeight: 20, color: ui.ink },
  block: { gap: 12, padding: 16, borderRadius: 20, backgroundColor: ui.card },
  blockTitle: { fontSize: 15, fontWeight: '700', color: ui.ink },
  step: { flexDirection: 'row', gap: 12 },
  mark: { width: 26, height: 26, lineHeight: 26, borderRadius: 13, overflow: 'hidden', textAlign: 'center', backgroundColor: ui.navyTint, color: ui.navy, fontFamily: 'monospace', fontSize: 13, fontWeight: '600' },
  part: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  number: { fontFamily: 'monospace', fontSize: 12, color: ui.muted },
  prose: { fontSize: 15, lineHeight: 22, color: ui.inkSoft },
  applies: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  plate: { borderWidth: 1, borderColor: ui.trackerIdle, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineText: { fontSize: 13, fontWeight: '600', color: ui.body },
  action: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH },
  actionText: { fontSize: 14, fontWeight: '700', color: ui.navy },
  choice: { minHeight: TOUCH, justifyContent: 'center' },
});
