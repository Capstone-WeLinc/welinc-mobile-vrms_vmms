import { useFocusEffect } from '@react-navigation/native';
import { AlertCircle, BookOpen, Camera, ChevronLeft, Minus, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { issueText } from '../logic/issueText';
import { AddPhotoSheet } from '../components/ticket/OtherTabs';
import { FixedBox, PhotoTile } from '../components/ticket/pieces';
import { useSendDraft } from '../hooks/useSendDraft';
import { useTicket } from '../hooks/useTicket';
import { MultiShotCamera } from '../camera/MultiShotCamera';
import { pendingPhotos, useTicketPhotos } from '../hooks/useTicketPhotos';
import { fixedFromSteps, hoursQuick, joinDays, parseDays, parseHours, sendBody, sendIssueError, sameSendForm, splitDays, startSendForm, stepDays, stepHours, typicalHoursOf, type SendIssueForm } from '../logic/forms';
import { NOT_FOLLOWED_REASONS, rememberNotFollowed, saidReason, type SaidWhy } from '../logic/knownFixes';
import { phoneMoves } from '../logic/moves';
import { hoursText, stepProgress } from '../logic/myTickets';
import { photoGroupFor, storedPhotoCounts } from '../logic/photos';
import { suggestedHours } from '../logic/splitHours';
import { effectiveTicketEntries } from '../logic/timeLog';
import { blockedText } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import { effectiveBlock } from '../sync/overlay';
import type { TicketDetail, TicketIssue } from '../types';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { FormChips } from '../ui/FormScreen';
import { Button, Card, ErrorLine, SkeletonRows } from '../ui/primitives';
import { closeTopSheet, type SheetHandle } from '../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, S2 (AC-19): Send for verification, one issue a page, then "Ready for
// the chief" with each answer, the After photos and Send. What was typed is kept on the phone
// (useSendDraft), so leaving never loses it.

export function SendFlowScreen({ navigation, route }: RepairsScreenProps<'SendFlow'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const photos = useTicketPhotos(userId, ticketId, ticket?.workStartedAt ?? null, Boolean(ticket), !offline, state.waiting);
  const draft = useSendDraft(ticketId);
  const [page, setPage] = useState(0);
  /** Edit on the last page: the issue's button goes back there. */
  const [editing, setEditing] = useState(false);
  const [tried, setTried] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const addSheet = useRef<SheetHandle>(null);
  const sent = useRef(false);
  const typed = useRef(false);
  const [said, setSaid] = useState<SaidWhy | null>(null);
  useEffect(() => {
    void readMeta<SaidWhy>('vrms_not_followed').then(setSaid).catch(() => undefined);
  }, []);

  // Spec 0039, AC-21: the hours from the log. Saved hours win in startSendForm, and a form the
  // person touched is a draft, so later reads (the waiting rows, a refresh) only move untouched forms
  const logged = useMemo(() => {
    if (!ticket?.timeLog) return new Map<string, number>();
    const now = new Date();
    const issues = ticket.issues.map((one) => ({
      id: one.id,
      steps: one.steps.map((s) => ({ checkedAt: s.checkedAt ? new Date(s.checkedAt) : null })),
    }));
    return new Map(suggestedHours(effectiveTicketEntries(ticket, state.waiting, now), issues, now).map((s) => [s.issueId, s.hours]));
  }, [state.waiting, ticket]);

  const back = useCallback(() => {
    if (editing) {
      setEditing(false);
      setPage(ticket?.issues.length ?? 0);
    } else if (page > 0) setPage(page - 1);
    else navigation.goBack();
  }, [editing, navigation, page, ticket?.issues.length]);

  // Android back goes one page back, like the arrow; an open sheet closes first
  useFocusEffect(
    useCallback(() => {
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!closeTopSheet()) back();
        return true;
      });
      return () => listener.remove();
    }, [back]),
  );

  const { clear } = draft;
  useEffect(
    () =>
      navigation.addListener('beforeRemove', () => {
        if (sent.current || !typed.current) return;
        showToast('Draft kept on this phone', { kind: 'info', action: { label: 'Discard', onPress: () => void clear() } });
      }),
    [clear, navigation],
  );

  if (!ticket) {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <TopBar onBack={() => navigation.goBack()} page={0} pages={0} />
        {state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={3} />}
      </View>
    );
  }

  const baseForms = Object.fromEntries(
    // Spec 0044 AC-33: the reason this phone already gave for the issue, if any
    ticket.issues.map((one) => [one.id, { ...startSendForm(one, logged.get(one.id) ?? null), notFollowedReason: saidReason(said, one) }]),
  );
  const forms = Object.fromEntries(
    ticket.issues.map((one) => [one.id, draft.forms[one.id] ?? baseForms[one.id]!]),
  );
  const errorOf = (issue: TicketIssue) => sendIssueError(issue, forms[issue.id]!);
  const last = ticket.issues.length;
  const issue = ticket.issues[page];

  const next = () => {
    if (!issue) return;
    if (errorOf(issue)) {
      setTried((all) => ({ ...all, [issue.id]: true }));
      haptic.warning();
      return;
    }
    setPage(editing ? last : page + 1);
    setEditing(false);
  };

  const rememberSent = async () => {
    const all = ticket.issues.reduce((now, one) => {
      const reason = forms[one.id]!.notFollowedReason;
      return reason && one.knowledgeEntry && !forms[one.id]!.followedKnownFix
        ? rememberNotFollowed(now, { entryId: one.knowledgeEntry.id, issueId: one.id, kind: 'NOT_FOLLOWED', reason })
        : now;
    }, said);
    if (all !== said) await writeMeta('vrms_not_followed', all).catch(() => undefined);
  };

  const send = async () => {
    setError(null);
    const wrong = ticket.issues.findIndex((one) => errorOf(one));
    if (wrong >= 0) {
      setTried((all) => ({ ...all, [ticket.issues[wrong]!.id]: true }));
      setPage(wrong);
      setEditing(true);
      haptic.warning();
      return;
    }
    const result = await state.move({ ...sendBody(ticket.issues, forms), lastUpdatedAt: ticket.updatedAt });
    if (!result.ok) {
      haptic.warning();
      setError(result.message);
      return;
    }
    sent.current = true;
    await rememberSent();
    // A queued send can still be refused later: the draft stays until the server has it
    if (!result.waiting) await clear();
    haptic.success();
    if (result.waiting) showQueued();
    else showToast('Sent to the chief', { description: 'The chief gets a push' });
    navigation.goBack();
  };

  const sendMove = phoneMoves(ticket).find((move) => move.to === 'FOR_VERIFICATION');
  const blocked = sendMove ? effectiveBlock(sendMove, state.waiting, storedPhotoCounts(photos.before, photos.after)) : null;
  const queued = pendingPhotos(state.waiting, photos.progress).filter((photo) => photo.group === 'AFTER');
  const afterCount = photos.after.length + queued.length;
  const hours = ticket.issues.reduce((sum, one) => sum + (forms[one.id]!.hours ?? 0), 0);

  return (
    <View style={[styles.page, { paddingTop: insets.top }, issue && { backgroundColor: ui.card }]}>
      <TopBar onBack={back} page={page} pages={last + 1} />
      {issue ? (
        <IssuePage
          key={issue.id}
          plate={ticket.vehiclePlate}
          issue={issue}
          form={forms[issue.id]!}
          error={tried[issue.id] ? errorOf(issue) : null}
          onChange={(form) => {
            // A form back at its start values is no draft (R15): it is dropped, not saved
            typed.current = draft.setForm(issue.id, form, sameSendForm(form, baseForms[issue.id]!));
          }}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.review}>
          <View style={styles.headings}>
            <Text style={styles.eyebrow}>Check and send · {ticket.vehiclePlate}</Text>
            <Text style={styles.title}>Ready for the chief</Text>
            <Text style={type.cap}>{hours > 0 ? `${hoursText(hours)} of work in all` : 'Time is optional'}</Text>
          </View>
          {ticket.issues.map((one, index) => {
            const form = forms[one.id]!;
            const followed = Boolean(one.knowledgeEntry) && form.followedKnownFix;
            return (
              <Card key={one.id} style={styles.answer}>
                <View style={styles.answerHead}>
                  <Text style={styles.answerTitle}>{one.description}</Text>
                  <Pressable
                    onPress={() => {
                      setEditing(true);
                      setPage(index);
                    }}
                    hitSlop={8}
                    style={styles.edit}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${one.description}`}
                  >
                    <Text style={styles.link}>Edit</Text>
                  </Pressable>
                </View>
                <FixedBox label={`${followed ? 'Followed the guide' : 'What fixed it'}${form.hours ? ` · ${hoursText(form.hours)}` : ''}`} text={form.whatFixedIt.trim() || (followed ? (one.knowledgeEntry?.name ?? null) : null)} />
              </Card>
            );
          })}
          <Card style={styles.answer}>
            <View style={styles.answerHead}>
              <Text style={styles.answerTitle}>
                After photos <Text style={type.cap}>{afterCount}</Text>
              </Text>
              {photos.canAdd && afterCount > 0 ? (
                <Pressable onPress={() => addSheet.current?.open()} hitSlop={8} style={styles.edit} accessibilityRole="button" accessibilityLabel="Add an After photo">
                  <Text style={styles.link}>Add</Text>
                </Pressable>
              ) : null}
            </View>
            {afterCount === 0 ? <Text style={type.row}>The chief checks the work from these.</Text> : null}
            <View style={styles.photos}>
              {photos.after.map((photo) => (
                <PhotoTile key={photo.id} uri={photo.thumbnailUrl ?? photo.url} at={photo.createdAt} size={84} label="After photo" />
              ))}
              {queued.map((photo) => (
                <PhotoTile key={photo.key} uri={photo.uri} note="Waiting" dim size={84} label="After photo" />
              ))}
            </View>
          </Card>
        </ScrollView>
      )}
      <KeyboardStickyView offset={{ opened: insets.bottom }} style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
        {issue ? (
          <Button label={editing ? 'Done' : 'Next'} onPress={next} />
        ) : (
          <>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {blocked === 'afterPhoto' && photos.canAdd ? (
              <Button label="Take an After photo" icon={Camera} onPress={() => void photos.add('camera')} />
            ) : (
              <>
                {blockedText(blocked) ? <Text style={type.row}>{blockedText(blocked)}</Text> : null}
                <Button
                  label={state.moving ? 'Sending…' : ticket.lastRejection ? 'Send for verification again' : 'Send for verification'}
                  disabled={Boolean(blocked) || state.moving || !sendMove || Boolean(state.waitingMoveTo)}
                  onPress={() => void send()}
                />
              </>
            )}
          </>
        )}
      </KeyboardStickyView>
      <MultiShotCamera {...photos.capture} />
      <AddPhotoSheet
        sheetRef={addSheet}
        group={photoGroupFor(ticket.workStartedAt)}
        onPick={(source) => {
          addSheet.current?.close();
          void photos.add(source);
        }}
      />
    </View>
  );
}

function IssuePage({ plate, issue, form, error, onChange }: { plate: string; issue: TicketIssue; form: SendIssueForm; error: string | null; onChange: (form: SendIssueForm) => void }) {
  const progress = stepProgress({ issues: [issue] });
  const followed = Boolean(issue.knowledgeEntry) && form.followedKnownFix;
  const fromSteps = !issue.resolutionNote && form.whatFixedIt.length > 0 && form.whatFixedIt === fixedFromSteps(issue.steps);
  return (
    <KeyboardAwareScrollView contentContainerStyle={styles.issue} keyboardShouldPersistTaps="handled" bottomOffset={96}>
      <Text style={styles.eyebrow}>What fixed it · {plate}</Text>
      <Text style={styles.title} accessibilityRole="header">
        {issueText(issue.description)}
      </Text>
      {progress.total > 0 ? (
        <Text style={type.cap}>{progress.ticked === progress.total ? `All ${progress.total} steps done` : `${progress.ticked} of ${progress.total} steps ticked`}</Text>
      ) : null}
      {issue.knowledgeEntry ? (
        <View style={styles.toggle}>
          <BookOpen size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.toggleText}>Followed the guide</Text>
            {issue.knowledgeEntry.name ? (
              <Text style={styles.small}>
                {issue.knowledgeEntry.name}
              </Text>
            ) : null}
          </View>
          <Switch
            value={form.followedKnownFix}
            onValueChange={(value) => onChange({ ...form, followedKnownFix: value })}
            trackColor={{ true: ui.navy, false: '#c3c9d6' }}
            thumbColor="#ffffff"
            accessibilityLabel="Followed the guide"
          />
        </View>
      ) : null}
      {issue.knowledgeEntry && !followed ? (
        <>
          <Text style={styles.label}>
            Why not?<Text style={styles.optional}> (optional)</Text>
          </Text>
          <FormChips options={NOT_FOLLOWED_REASONS} picked={form.notFollowedReason ?? null} onPick={(id) => onChange({ ...form, notFollowedReason: id === form.notFollowedReason ? null : id })} label="Why not" />
        </>
      ) : null}
      <Text style={styles.label}>
        What fixed it
        {followed ? <Text style={styles.optional}> (optional)</Text> : null}
      </Text>
      <TextInput
        value={form.whatFixedIt}
        onChangeText={(text) => onChange({ ...form, whatFixedIt: text.slice(0, 500) })}
        placeholder="Type it, or speak with your keyboard’s mic"
        placeholderTextColor={ui.faint}
        multiline
        style={[styles.input, error ? styles.inputBad : null]}
        accessibilityLabel={`What fixed ${issueText(issue.description)}`}
      />
      <View style={styles.under}>
        {error ? (
          <View style={styles.errorRow}>
            <AlertCircle size={ICON.md} color={ui.lateFg} strokeWidth={ICON.stroke} />
            <Text style={[styles.error, { flexShrink: 1 }]}>{error}</Text>
          </View>
        ) : fromSteps ? (
          <Text style={[styles.small, { flex: 1, minWidth: 0 }]}>From the steps you ticked. Change anything.</Text>
        ) : null}
        <Text style={[styles.small, { marginLeft: 'auto' }]}>{form.whatFixedIt.trim().length} / 500</Text>
      </View>
      <HoursField hours={form.hours} quick={hoursQuick(typicalHoursOf(issue))} typical={typicalHoursOf(issue)} onChange={(hours) => onChange({ ...form, hours })} />
    </KeyboardAwareScrollView>
  );
}

/**
 * Time on an issue: the common values as chips, then whole working days and quarter hours, each
 * by stepper or typed (QA: long jobs in days). 1 d = 8 h; the hours are what is sent.
 */
export function HoursField({ hours, quick, typical, onChange }: { hours: number | null; quick: number[]; typical: number | null; onChange: (hours: number | null) => void }) {
  const parts = splitDays(hours);
  // Typing 8 or more hours makes a day at once; the next key must not add that day again, so the
  // days are held as they were when the Hours box got focus
  const [daysAtFocus, setDaysAtFocus] = useState<number | null>(null);
  const caption = typical ? `Usually about ${hoursText(typical)}. 1 d = 8 h of work` : 'Optional. 1 d = 8 h of work';
  return (
    <View style={{ gap: 10, marginTop: 12 }}>
      <View>
        <Text style={styles.hoursLabel}>Time on this issue</Text>
        <Text style={styles.small}>{caption}</Text>
      </View>
      <UnitStepper
        label="Days"
        unit="day"
        value={parts.days}
        shown={String(parts.days)}
        keyboard="number-pad"
        parse={parseDays}
        onType={(days) => onChange(joinDays(days, parts.hours))}
        onStep={(direction) => onChange(stepDays(hours, direction))}
      />
      <UnitStepper
        label="Hours"
        unit="hour"
        value={parts.hours}
        shown={String(parts.hours)}
        keyboard="decimal-pad"
        parse={(text) => (text.trim() ? parseHours(text) : 0)}
        onFocus={() => setDaysAtFocus(parts.days)}
        onBlur={() => setDaysAtFocus(null)}
        onType={(typed) => onChange(joinDays(daysAtFocus ?? parts.days, typed))}
        onStep={(direction) => {
          setDaysAtFocus(null);
          onChange(stepHours(hours, direction));
        }}
      />
      <View style={styles.quick}>
        {quick.map((value) => {
          const on = hours === value;
          return (
            <Pressable
              key={value}
              onPress={() => {
                haptic.tick();
                onChange(on ? null : value);
              }}
              style={[styles.quickChip, on && { backgroundColor: ui.navy }]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={hoursText(value)}
            >
              <Text style={[styles.quickText, on && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>{hoursText(value).replace('.0 h', ' h')}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** One unit of the time field: label, then minus, the typed value and plus. */
function UnitStepper({
  label,
  unit,
  value,
  shown,
  keyboard,
  parse,
  onType,
  onStep,
  onFocus,
  onBlur,
}: {
  label: string;
  unit: string;
  value: number;
  shown: string;
  keyboard: 'number-pad' | 'decimal-pad';
  parse: (text: string) => number | null;
  onType: (value: number) => void;
  onStep: (direction: 1 | -1) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <View style={styles.hoursRow}>
      <Text style={[styles.hoursLabel, { flex: 1 }]}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable onPress={() => { setText(null); onStep(-1); }} style={styles.stepButton} accessibilityRole="button" accessibilityLabel={`One ${unit} less`}>
          <Minus size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        </Pressable>
        <TextInput
          value={text ?? (value === 0 ? '' : shown)}
          onFocus={() => {
            setText(value === 0 ? '' : shown);
            onFocus?.();
          }}
          onChangeText={(typed) => {
            setText(typed);
            const parsed = parse(typed);
            if (parsed !== null) onType(parsed);
          }}
          onBlur={() => {
            setText(null);
            onBlur?.();
          }}
          placeholder="0"
          placeholderTextColor={ui.faint}
          keyboardType={keyboard}
          selectTextOnFocus
          style={styles.hours}
          accessibilityLabel={`${label} on this issue`}
        />
        <Pressable onPress={() => { setText(null); onStep(1); }} style={styles.stepButton} accessibilityRole="button" accessibilityLabel={`One ${unit} more`}>
          <Plus size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        </Pressable>
      </View>
    </View>
  );
}

function TopBar({ onBack, page, pages }: { onBack: () => void; page: number; pages: number }) {
  return (
    <View style={styles.topbar}>
      <Pressable onPress={onBack} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
        <ChevronLeft size={ICON.lg} color={ui.navy} />
      </Pressable>
      <View style={styles.progress}>
        {Array.from({ length: pages }, (_, index) => (
          <View key={index} style={[styles.progressBar, index <= page && { backgroundColor: ui.navy }]} />
        ))}
      </View>
      {pages > 0 ? (
        <Text style={styles.progressText} accessibilityLabel={`Page ${page + 1} of ${pages}`}>
          {page + 1} / {pages}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  topbar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingLeft: 4, paddingRight: 16 },
  back: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  progress: { flex: 1, flexDirection: 'row', gap: 4 },
  progressBar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: ui.navyTint },
  progressText: { minWidth: 44, textAlign: 'right', fontFamily: 'monospace', fontSize: 14, fontWeight: '600', color: ui.body },
  issue: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24 },
  review: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 },
  headings: { paddingHorizontal: 4 },
  eyebrow: { fontSize: 13, fontWeight: '600', color: ui.muted },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5, lineHeight: 30, color: ui.ink, marginTop: 4, marginBottom: 4 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, paddingHorizontal: 12, paddingVertical: 8, minHeight: 56, borderRadius: 12, borderWidth: 1, borderColor: ui.tabLine },
  toggleText: { fontSize: 14, fontWeight: '600', color: ui.ink },
  small: { fontSize: 12, color: ui.mutedStrong },
  label: { fontSize: 13, fontWeight: '600', color: ui.body, marginTop: 16, marginBottom: 6 },
  optional: { fontWeight: '500', color: ui.mutedStrong },
  input: { minHeight: 150, borderRadius: 12, borderWidth: 1.5, borderColor: ui.trackerIdle, backgroundColor: ui.card, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, lineHeight: 22, color: ui.ink, textAlignVertical: 'top' },
  inputBad: { borderColor: ui.lateFg, borderWidth: 2 },
  under: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 6 },
  errorRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  error: { fontSize: 13, color: ui.lateFg, fontWeight: '600' },
  hoursRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hoursLabel: { fontSize: 13, fontWeight: '600', color: ui.body },
  stepper: { flexDirection: 'row', alignItems: 'center', width: 164, minHeight: TOUCH, borderRadius: 12, borderWidth: 1.5, borderColor: ui.trackerIdle, backgroundColor: ui.card },
  stepButton: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  hours: { flex: 1, padding: 0, textAlign: 'center', fontSize: 16, fontWeight: '600', color: ui.ink },
  quick: { flexDirection: 'row', gap: 8 },
  quickChip: { flex: 1, minHeight: TOUCH, paddingHorizontal: 4, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.soft },
  quickText: { fontSize: 14, fontWeight: '600', color: ui.navy },
  answer: { paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  answerHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  answerTitle: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '600', lineHeight: 21, color: ui.ink },
  edit: { minHeight: TOUCH, minWidth: TOUCH, alignItems: 'flex-end', justifyContent: 'center' },
  link: { color: ui.navy, fontWeight: '600', fontSize: 14, lineHeight: 21 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 8 },
});
