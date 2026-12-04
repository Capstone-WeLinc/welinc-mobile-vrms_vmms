import { AlertTriangle, BookOpen, Check, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, CloudOff, History, Lightbulb, ListChecks, Lock, ShieldAlert, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { issueCategory, issueText } from '../../logic/issueText';
import { vrmsErrorMessage } from '../../api/client';
import { fetchKnowledgeEntry } from '../../api/endpoints';
import { askDiagnosis, fetchLatestDiagnosis, type AiFeedback, type CaseSummary, type Diagnosis } from '../../api/ticketReads';
import { myRating, type LocalRatings } from '../../logic/aiRating';
import { hoursText, stepProgress } from '../../logic/myTickets';
import { ago } from '../../logic/format';
import { changedStepsLine, type StepsMode, type SuggestionMark } from '../../logic/ticketRules';
import { readKnowledgeEntry, readMeta } from '../../repositories/ticketCache';
import type { KnowledgeEntryDetail, TicketDetail, TicketIssue, TicketView } from '../../types';
import { haptic } from '../../ui/feedback';
import { Button, Card, EmptyState, IconButton, SkeletonRows } from '../../ui/primitives';
import { FixedBox } from './pieces';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002, T2e Work (AC-14, AC-17, AC-24): the AI row first, then each issue
// with its Safety strip (F3), its steps (tap to tick, a Next marker on the first unticked one),
// an Edit steps icon, and the known fix as a slim row that opens the F1 sheet.

type Props = {
  userId: string;
  ticket: TicketView | TicketDetail;
  mode: StepsMode;
  showAi: boolean;
  offline: boolean;
  canEdit: boolean;
  onTick: (issueId: string, stepId: string, checked: boolean) => void;
  onEditSteps: (issueId: string) => void;
  onSuggestChange: (issue: TicketIssue) => void;
  /** Rendered over an issue's steps (its step edits waiting or refused, AC-22). */
  renderIssueTop?: (issue: TicketIssue) => React.ReactNode;
  /** Rendered under an issue's steps (the Suggest card, AC-23). */
  renderIssueFooter?: (issue: TicketIssue) => React.ReactNode;
  /** The issue's suggestion, waiting to send or sent (AC-23). */
  suggestionOf: (issueId: string) => SuggestionMark | null;
  onOpenTicket: (ticketId: string) => void;
  /** Opens the AI rating form, with what was said before. */
  onRate: (diagnosisId: string, rating: Partial<AiFeedback> | null) => void;
};

export function WorkTab(props: Props) {
  const { ticket, mode } = props;
  return (
    <View style={styles.stack}>
      {props.showAi ? <AiRow ticketId={ticket.id} offline={props.offline} onOpenTicket={props.onOpenTicket} onRate={props.onRate} /> : null}
      {mode === 'dimmed' ? (
        <View style={styles.hint}>
          <Lock size={15} color={ui.inkSoft} strokeWidth={2.2} />
          <Text style={styles.hintText}>Start work to tick steps</Text>
        </View>
      ) : null}
      {ticket.issues.map((issue) => (
        <IssueCard key={issue.id} issue={issue} {...props} />
      ))}
    </View>
  );
}

function IssueCard({ issue, mode, canEdit, onTick, onEditSteps, onSuggestChange, renderIssueTop, renderIssueFooter, suggestionOf, userId, offline, ticket }: Props & { issue: TicketIssue }) {
  const steps = [...issue.steps].sort((a, b) => a.position - b.position);
  const progress = stepProgress({ issues: [issue] });
  const nextId = steps.find((step) => !step.checkedAt)?.id;
  const fixSheet = useRef<SheetHandle>(null);
  const safety = issue.knowledgeEntry?.safetyNotes;
  const suggestion = suggestionOf(issue.id);
  const category = issueCategory(issue);
  return (
    <Card style={styles.issue}>
      <View style={styles.issueHead}>
        <Text style={styles.issueTitle}>{issueText(issue.description)}</Text>
        <Text style={[styles.count, progress.total > 0 && progress.ticked === progress.total && { color: ui.ok }]}>
          {progress.ticked}/{progress.total}
        </Text>
        {canEdit ? <IconButton icon={ListChecks} label={`Edit steps for ${issueText(issue.description)}`} onPress={() => onEditSteps(issue.id)} /> : null}
      </View>
      {category || issue.knowledgeEntry ? (
        <View style={styles.under}>
          <Text style={[type.cap, { flex: 1 }]}>{category}</Text>
          {issue.knowledgeEntry ? (
            <Pressable onPress={() => fixSheet.current?.open()} hitSlop={12} style={({ pressed }) => [styles.fixChip, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Known fix: ${issue.knowledgeEntry.name ?? 'open it'}`}>
              <BookOpen size={14} color={ui.navy} strokeWidth={2.2} />
              <Text style={styles.fixChipText}>Known fix</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {safety ? (
        <View style={styles.safety} accessibilityRole="alert">
          <AlertTriangle size={16} color={ui.soonFg} strokeWidth={2.2} />
          {/* Shown in full: a cut off safety warning is worse than none */}
          <Text style={styles.safetyText}>
            <Text style={{ fontWeight: '700' }}>Safety · </Text>
            {safety}
          </Text>
        </View>
      ) : null}
      {renderIssueTop?.(issue)}
      {steps.map((step) => {
        const done = Boolean(step.checkedAt);
        const tickable = mode === 'tick';
        const isNext = step.id === nextId && tickable;
        const tag = step.origin === 'ADDED' ? 'Added' : step.editedAt ? 'Edited' : null;
        return (
          <Pressable
            key={step.id}
            disabled={!tickable}
            onPress={() => {
              haptic.tick();
              onTick(issue.id, step.id, !done);
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done, disabled: !tickable }}
            accessibilityLabel={step.text}
            style={({ pressed }) => [styles.step, pressed && { backgroundColor: ui.softPress }]}
          >
            <View style={[styles.box, mode === 'dimmed' && styles.boxLocked, done && styles.boxOn]}>{done ? <Check size={16} color="#ffffff" strokeWidth={3} /> : null}</View>
            <View style={{ flex: 1, paddingTop: 2 }}>
              <Text style={[styles.stepText, done && { color: ui.muted }, isNext && { fontWeight: '600' }]}>{step.text}</Text>
              {isNext || tag ? (
                <View style={styles.pills}>
                  {isNext ? <Text style={styles.next}>NEXT</Text> : null}
                  {tag ? <Text style={styles.tag}>{tag}</Text> : null}
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      {issue.resolutionNote || issue.hoursSpent ? (
        <View style={styles.fixed}>
          <FixedBox label={`${issue.resolutionNote ? 'What fixed it' : 'Followed the known fix'}${issue.hoursSpent ? ` · ${hoursText(issue.hoursSpent)}` : ''}`} text={issue.resolutionNote} />
        </View>
      ) : null}
      {suggestion ? (
        <View style={{ marginHorizontal: 16, marginTop: 8 }}>
          <SuggestionLine mark={suggestion} sent="Suggested to the knowledge base" />
        </View>
      ) : (
        renderIssueFooter?.(issue)
      )}
      {issue.knowledgeEntry ? (
        <KnowledgeSheet
          ref={fixSheet}
          userId={userId}
          issue={issue}
          plate={ticket.vehiclePlate}
          offline={offline}
          suggestion={suggestion}
          onSuggestChange={() => {
            fixSheet.current?.close();
            onSuggestChange(issue);
          }}
        />
      ) : null}
    </Card>
  );
}

function SuggestionLine({ mark, sent }: { mark: SuggestionMark; sent: string }) {
  const waiting = mark.state === 'waiting';
  const Icon = waiting ? CloudOff : CheckCircle2;
  const color = waiting ? ui.body : ui.ok;
  return (
    <View style={styles.suggestion}>
      <Icon size={15} color={color} strokeWidth={2.2} />
      <Text style={[styles.suggestionText, { color }]}>{mark.state === 'waiting' ? 'Suggestion waiting to send' : `${sent} · ${ago(mark.at)}`}</Text>
    </View>
  );
}

const KnowledgeSheet = ({
  ref,
  userId,
  issue,
  plate,
  offline,
  suggestion,
  onSuggestChange,
}: {
  ref: React.Ref<SheetHandle>;
  userId: string;
  issue: TicketIssue;
  plate: string;
  offline: boolean;
  suggestion: SuggestionMark | null;
  onSuggestChange: () => void;
}) => {
  const [entry, setEntry] = useState<KnowledgeEntryDetail | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [folded, setFolded] = useState(true);
  const entryId = issue.knowledgeEntry!.id;

  const load = useCallback(async () => {
    const cached = await readKnowledgeEntry(userId, entryId).catch(() => null);
    if (cached) {
      setEntry(cached.entry);
      setSavedAt(cached.fetchedAt);
    }
    if (offline) return;
    try {
      const fresh = await fetchKnowledgeEntry(userId, entryId);
      if (fresh) {
        setEntry(fresh);
        setSavedAt(null);
      } else setGone(true);
    } catch {
      // The saved copy stays on screen
    }
  }, [entryId, offline, userId]);

  const changed = changedStepsLine(issue);
  const repeat = entry?.repeatVehicles.find((row) => row.plate === plate);
  const added = issue.steps.filter((step) => step.origin === 'ADDED');
  const Chevron = folded ? ChevronDown : ChevronUp;
  return (
    <Sheet ref={ref} snap="80%" onClosed={() => setFolded(true)}>
      <LoadOnOpen load={load} />
      <View>
        <Text style={styles.kfCap}>Known fix</Text>
        <Text style={styles.kfName} accessibilityRole="header">
          {entry?.name ?? issue.knowledgeEntry?.name ?? 'Known fix'}
        </Text>
        {entry && !gone ? (
          <Text style={type.cap}>
            {entry.stats.typicalHours != null ? `About ${hoursText(entry.stats.typicalHours)} of work · ` : ''}Seen {entry.stats.seenCount} {entry.stats.seenCount === 1 ? 'time' : 'times'}
          </Text>
        ) : null}
      </View>
      {savedAt && offline ? <Text style={type.cap}>Saved on this phone · {new Date(savedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</Text> : null}
      {gone ? <EmptyState icon={BookOpen} title="This known fix isn’t available" body="An admin turned it off or removed it. Your steps stay as they are." /> : null}
      {!entry && !gone ? offline ? <Text style={type.row}>This known fix needs a connection the first time.</Text> : <SkeletonRows count={3} /> : null}
      {entry && !gone ? (
        <>
          {entry.safetyNotes ? (
            <View style={[styles.callout, { backgroundColor: ui.soonBg }]}>
              <AlertTriangle size={18} color={ui.soonFg} strokeWidth={2.2} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.calloutTitle, { color: '#4a3000' }]}>Safety</Text>
                <Text style={[styles.calloutText, { color: '#4a3000' }]}>{entry.safetyNotes}</Text>
              </View>
            </View>
          ) : null}
          {repeat ? (
            <View style={[styles.callout, { backgroundColor: '#e9ebf6' }]}>
              <History size={18} color={ui.navy} strokeWidth={2.2} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.calloutTitle, { color: '#1e2350' }]}>Came back on this truck</Text>
                <Text style={[styles.calloutText, { color: '#1e2350' }]}>
                  {plate} had this {repeat.count} {repeat.count === 1 ? 'time' : 'times'}. Look past the usual cause.
                </Text>
              </View>
            </View>
          ) : null}
          {entry.parts.length > 0 ? (
            <Block title="Have ready">
              <View style={styles.parts}>
                {entry.parts.map((part) => (
                  <Text key={part.position} style={styles.part}>
                    {part.name}
                  </Text>
                ))}
              </View>
            </Block>
          ) : null}
          {entry.symptoms ? (
            <Block title="What it looks like">
              <Text style={styles.prose}>{entry.symptoms}</Text>
            </Block>
          ) : null}
          <Pressable onPress={() => setFolded(!folded)} style={styles.kfFold} accessibilityRole="button" accessibilityState={{ expanded: !folded }}>
            <View style={{ flex: 1 }}>
              <Text style={type.h2}>
                The fix’s {entry.steps.length} {entry.steps.length === 1 ? 'step' : 'steps'}
              </Text>
              <Text style={type.cap}>{changed ? `Your list started from these. ${changed}.` : 'Your list follows the fix as it is.'}</Text>
            </View>
            <Chevron size={18} color={ui.muted} />
          </Pressable>
          {!folded ? (
            <View style={{ gap: 12 }}>
              {entry.steps.map((step) => (
                <View key={step.position} style={styles.kfStep}>
                  <Text style={styles.kfNumber}>{step.position}</Text>
                  <Text style={[type.body, { flex: 1, paddingTop: 3 }]}>{step.text}</Text>
                </View>
              ))}
              {added.map((step) => (
                <View key={step.id} style={styles.kfStep}>
                  <Text style={styles.kfNumber}>+</Text>
                  <View style={{ flex: 1, paddingTop: 3 }}>
                    <Text style={type.body}>{step.text}</Text>
                    <Text style={type.cap}>Added on this job. It isn’t in the fix.</Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          {suggestion ? (
            <SuggestionLine mark={suggestion} sent="You suggested a change" />
          ) : (
            <Pressable onPress={onSuggestChange} style={styles.kfSuggest} accessibilityRole="button">
              <Lightbulb size={16} color={ui.navy} strokeWidth={2.2} />
              <Text style={styles.link}>Suggest a change to this fix</Text>
            </Pressable>
          )}
        </>
      ) : null}
    </Sheet>
  );
};

/** Loads once when the sheet's content first mounts (the sheet mounts its content on open). */
function LoadOnOpen({ load }: { load: () => Promise<void> }) {
  useEffect(() => {
    void load();
  }, [load]);
  return null;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <Text style={styles.blockTitle}>{title}</Text>
      {children}
    </View>
  );
}

function AiRow({ ticketId, offline, onOpenTicket, onRate }: { ticketId: string; offline: boolean; onOpenTicket: (id: string) => void; onRate: Props['onRate'] }) {
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [local, setLocal] = useState<LocalRatings>({});
  const sheet = useRef<SheetHandle>(null);

  useEffect(() => {
    if (offline) return;
    let active = true;
    fetchLatestDiagnosis(ticketId)
      .then((data) => active && setDiagnosis(data))
      .catch(() => active && setDiagnosis(null));
    return () => {
      active = false;
    };
  }, [offline, ticketId]);

  // Read again on focus: the rating form saves this phone's copy before it pops back
  useFocusEffect(
    useCallback(() => {
      void readMeta<LocalRatings>('vrms_ai_ratings').then((value) => setLocal(value ?? {})).catch(() => undefined);
    }, []),
  );
  const rating = diagnosis ? myRating(diagnosis.myFeedback, local[diagnosis.id]) : null;

  const ask = async () => {
    setAsking(true);
    setError(null);
    try {
      setDiagnosis(await askDiagnosis(ticketId));
      sheet.current?.open();
    } catch (failure) {
      const code = (failure as { response?: { data?: { code?: string } } }).response?.data?.code;
      setError(code === 'AI_UNAVAILABLE' ? "The AI isn't available right now" : vrmsErrorMessage(failure, "The AI couldn't answer."));
    } finally {
      setAsking(false);
    }
  };

  if (offline && !diagnosis) return null;
  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.aiRow, pressed && { transform: [{ scale: 0.98 }] }]}
        onPress={() => (diagnosis ? sheet.current?.open() : void ask())}
        disabled={asking}
        accessibilityRole="button"
      >
        <View style={styles.aiIcon}>
          <Sparkles size={18} color={ui.navy} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          {diagnosis ? (
            <>
              <View style={styles.aiCap}>
                <Text style={type.cap}>AI diagnosis · {diagnosis.confidence} confidence</Text>
                {diagnosis.result.safetyNote ? (
                  <>
                    <ShieldAlert size={12} color="#b45309" strokeWidth={2.4} />
                    <Text style={styles.aiSafety}>Safety</Text>
                  </>
                ) : null}
              </View>
              <Text style={styles.aiTitle} numberOfLines={1}>
                {diagnosis.result.summary}
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.aiTitle}>Not sure where to start?</Text>
              <Text style={[type.cap, error ? { color: ui.lateFg } : null]}>{error ?? 'AI reads the issue, this truck’s past repairs and similar fleet jobs.'}</Text>
            </>
          )}
        </View>
        {diagnosis ? <ChevronRight size={18} color={ui.faint} /> : <Text style={styles.aiAsk}>{asking ? 'Asking…' : error ? 'Retry' : 'Ask AI'}</Text>}
      </Pressable>
      {diagnosis ? <AiSheet
          ref={sheet}
          diagnosis={diagnosis}
          onOpenTicket={onOpenTicket}
          rating={rating}
          onRate={(value) => {
            sheet.current?.close();
            onRate(diagnosis.id, value);
          }}
        /> : null}
    </>
  );
}

type Similar = Diagnosis['similar'][number];

const AiSheet = ({ ref, diagnosis, rating, onOpenTicket, onRate }: { ref: React.Ref<SheetHandle>; diagnosis: Diagnosis; rating: AiFeedback | null; onOpenTicket: (id: string) => void; onRate: (value: Partial<AiFeedback> | null) => void }) => {
  const caseSheet = useRef<SheetHandle>(null);
  const [shown, setShown] = useState<Similar | null>(null);
  const { result } = diagnosis;
  return (
    <>
      <Sheet ref={ref} snap="85%" title="AI diagnosis">
        <Text style={styles.prose}>{result.summary}</Text>
        <Text style={type.cap}>
          {diagnosis.confidence} confidence · About {hoursText(result.estimatedHours)}
        </Text>
        {result.safetyNote ? (
          <View style={[styles.callout, { backgroundColor: ui.soonBg }]}>
            <AlertTriangle size={18} color={ui.soonFg} strokeWidth={2.2} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.calloutTitle, { color: '#4a3000' }]}>Safety</Text>
              <Text style={[styles.calloutText, { color: '#4a3000' }]}>{result.safetyNote}</Text>
            </View>
          </View>
        ) : null}
        <Block title="Likely causes">
          {result.probableCauses.map((cause, index) => (
            <View key={cause} style={styles.kfStep}>
              <Text style={styles.kfNumber}>{index + 1}</Text>
              <Text style={[type.body, { flex: 1, paddingTop: 3 }]}>{cause}</Text>
            </View>
          ))}
        </Block>
        {result.recommendedParts.length > 0 ? (
          <Block title="Parts to have ready">
            <View style={styles.parts}>
              {result.recommendedParts.map((part) => (
                <Text key={part.partName} style={styles.part}>
                  {part.partName}
                </Text>
              ))}
            </View>
          </Block>
        ) : null}
        {diagnosis.similar.length > 0 ? (
          <Block title="Similar fleet repairs">
            {diagnosis.similar.map((item) => (
              <Pressable
                key={item.ticketId}
                onPress={() => {
                  if (!item.summary) return onOpenTicket(item.ticketId);
                  setShown(item);
                  caseSheet.current?.open();
                }}
                style={({ pressed }) => [styles.similar, pressed && { backgroundColor: ui.soft }]}
                accessibilityRole="button"
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={type.body} numberOfLines={2}>
                    {item.summary?.problem ?? item.description}
                  </Text>
                  <Text style={styles.similarNumber}>{[item.summary?.plate, item.repairNumber].filter(Boolean).join(' · ')}</Text>
                </View>
                <ChevronRight size={18} color={ui.faint} />
              </Pressable>
            ))}
          </Block>
        ) : null}
        {rating ? (
          <Pressable onPress={() => onRate(rating)} style={styles.rating} accessibilityRole="button" accessibilityLabel="Edit your rating">
            <View style={{ flex: 1 }}>
              <Text style={type.h2}>Your rating</Text>
              <Text style={type.row} numberOfLines={1}>
                {rating.helpful ? 'Right' : 'Not right'}
                {rating.rating ? <Text style={{ color: '#b7791f' }}> · {'★'.repeat(rating.rating)}</Text> : null}
                {rating.comment ? ` · ${rating.comment}` : ''}
              </Text>
            </View>
            <Text style={styles.link}>Edit</Text>
          </Pressable>
        ) : (
          <View style={styles.rating}>
            <Text style={[type.h2, { flex: 1 }]}>Was this right?</Text>
            <Button label="Yes" icon={ThumbsUp} tone="line" style={styles.rateButton} onPress={() => onRate({ helpful: true })} />
            <Button label="No" icon={ThumbsDown} tone="line" style={styles.rateButton} onPress={() => onRate({ helpful: false })} />
          </View>
        )}
      </Sheet>
      <Sheet ref={caseSheet}>{shown?.summary ? <CaseView number={shown.repairNumber} summary={shown.summary} /> : null}</Sheet>
    </>
  );
};

/** One similar repair: what was wrong and what fixed it, without opening someone else's ticket. */
function CaseView({ number, summary }: { number: string; summary: CaseSummary }) {
  const facts = [summary.category, summary.hours ? hoursText(summary.hours) : null, summary.closedAt ? new Date(summary.closedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null].filter(Boolean);
  return (
    <>
      <View>
        <Text style={styles.similarNumber}>{[summary.plate, number].filter(Boolean).join(' · ')}</Text>
        <Text style={styles.kfName}>{summary.problem ?? 'Similar repair'}</Text>
        <Text style={type.cap}>{facts.join(' · ')}</Text>
      </View>
      {summary.fix || summary.followedKnownFix ? <FixedBox label={summary.followedKnownFix ? 'Followed the known fix' : 'What fixed it'} text={summary.fix} /> : null}
      {summary.parts.length > 0 ? (
        <Block title="Parts used">
          <View style={styles.parts}>
            {summary.parts.map((part, index) => (
              <Text key={`${part.name}-${index}`} style={styles.part}>
                {part.name}
                {part.quantity && part.quantity > 1 ? ` × ${part.quantity}` : ''}
              </Text>
            ))}
          </View>
        </Block>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  similar: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: ui.softPress },
  similarNumber: { fontFamily: 'monospace', fontSize: 12, color: ui.mutedStrong, marginTop: 2 },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 64, paddingTop: 12, marginTop: 6, borderTopWidth: 1, borderTopColor: ui.chip },
  rateButton: { minHeight: TOUCH, paddingHorizontal: 14 },
  stack: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 12, borderRadius: 12, backgroundColor: ui.soft },
  hintText: { fontSize: 14, color: ui.inkSoft },
  issue: { paddingBottom: 12 },
  issueHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: 8, paddingTop: 8, minHeight: 52 },
  issueTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: ui.ink, lineHeight: 21 },
  count: { fontFamily: 'monospace', fontSize: 13, fontWeight: '600', color: ui.muted },
  safety: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginHorizontal: 12, marginTop: 2, marginBottom: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: ui.soonBg },
  safetyText: { flex: 1, color: '#4a3000', fontSize: 14, lineHeight: 19 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 11, minHeight: TOUCH },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  stepText: { fontSize: 15, lineHeight: 20, color: ui.ink },
  boxLocked: { backgroundColor: ui.page, borderColor: '#dde2ea' },
  pills: { flexDirection: 'row', gap: 6, marginTop: 4 },
  next: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  tag: { fontSize: 11, fontWeight: '600', color: ui.body, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  fixed: { marginHorizontal: 12, marginTop: 6 },
  under: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  fixChip: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: ui.navyTint },
  fixChipText: { fontSize: 12, fontWeight: '600', color: ui.navy },
  link: { color: ui.navy, fontWeight: '700', fontSize: 14 },
  aiRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, backgroundColor: ui.card, minHeight: 64 },
  aiIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  aiCap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  aiSafety: { fontSize: 11, fontWeight: '700', color: '#b45309' },
  aiTitle: { fontSize: 15, fontWeight: '600', color: ui.ink },
  aiAsk: { minHeight: 40, lineHeight: 40, paddingHorizontal: 14, borderRadius: 12, overflow: 'hidden', backgroundColor: ui.navy, color: '#ffffff', fontSize: 14, fontWeight: '600' },
  kfCap: { fontSize: 13, fontWeight: '600', color: ui.mutedStrong },
  kfName: { fontSize: 19, fontWeight: '700', lineHeight: 25, color: ui.ink, marginVertical: 2 },
  callout: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  calloutTitle: { fontSize: 14, fontWeight: '700' },
  calloutText: { fontSize: 14, lineHeight: 20 },
  blockTitle: { fontSize: 15, fontWeight: '700', color: ui.ink },
  prose: { fontSize: 15, lineHeight: 22, color: ui.inkSoft },
  parts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  part: { fontSize: 14, color: ui.ink, borderWidth: 1, borderColor: '#dfe3ec', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, overflow: 'hidden' },
  kfFold: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, backgroundColor: ui.softPress, marginTop: 6 },
  kfStep: { flexDirection: 'row', gap: 12 },
  kfNumber: { width: 26, height: 26, lineHeight: 26, borderRadius: 13, overflow: 'hidden', textAlign: 'center', backgroundColor: ui.navyTint, color: ui.navy, fontFamily: 'monospace', fontSize: 13, fontWeight: '600' },
  suggestion: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  suggestionText: { flex: 1, fontSize: 13, fontWeight: '600' },
  kfSuggest: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH },
});
