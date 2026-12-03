import { Check, ChevronRight, ListChecks, ShieldAlert, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { isOfflineError, vrmsErrorMessage } from '../../api/client';
import { fetchKnowledgeEntry } from '../../api/endpoints';
import { askDiagnosis, fetchLatestDiagnosis, rateDiagnosis, type Diagnosis } from '../../api/ticketReads';
import { hoursText, stepProgress } from '../../logic/myTickets';
import { changedStepsLine, type StepsMode } from '../../logic/ticketRules';
import { readKnowledgeEntry } from '../../repositories/ticketCache';
import type { KnowledgeEntryDetail, TicketDetail, TicketIssue, TicketView } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, Card, IconButton } from '../../ui/primitives';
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
  /** Rendered under an issue's steps (the Suggest card, AC-23). */
  renderIssueFooter?: (issue: TicketIssue) => React.ReactNode;
  onOpenTicket: (ticketId: string) => void;
  /** Opens the AI rating form for a comment (typing never happens in a sheet). */
  onRateComment: (diagnosisId: string, helpful: boolean | null, rating: number) => void;
  /** AC-26: the chief's review leads with the After photos, steps folded. */
  review?: { afterPhotos: { id: string; uri: string }[] };
};

export function WorkTab(props: Props) {
  const { ticket, mode } = props;
  return (
    <View style={styles.stack}>
      {props.showAi ? <AiRow ticketId={ticket.id} offline={props.offline} onOpenTicket={props.onOpenTicket} onRateComment={props.onRateComment} /> : null}
      {props.review ? (
        <Card style={{ padding: 14, gap: 8 }}>
          <Text style={[type.cap, { fontWeight: '700', letterSpacing: 0.3 }]}>AFTER PHOTOS · {props.review.afterPhotos.length}</Text>
          {props.review.afterPhotos.length === 0 ? <Text style={type.body}>No After photo on this ticket.</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {props.review.afterPhotos.map((photo) => (
              <Image key={photo.id} source={{ uri: photo.uri }} style={styles.reviewThumb} />
            ))}
          </ScrollView>
        </Card>
      ) : null}
      {mode === 'dimmed' ? <Text style={styles.hint}>Start work to tick steps</Text> : null}
      {ticket.issues.map((issue) => (
        <IssueCard key={issue.id} issue={issue} {...props} />
      ))}
    </View>
  );
}

function IssueCard({ issue, mode, canEdit, onTick, onEditSteps, onSuggestChange, renderIssueFooter, userId, offline, ticket, review }: Props & { issue: TicketIssue }) {
  const steps = [...issue.steps].sort((a, b) => a.position - b.position);
  const [stepsOpen, setStepsOpen] = useState(!review);
  const progress = stepProgress({ issues: [issue] });
  const nextId = steps.find((step) => !step.checkedAt)?.id;
  const fixSheet = useRef<SheetHandle>(null);
  const safety = issue.knowledgeEntry?.safetyNotes;
  return (
    <Card style={styles.issue}>
      <View style={styles.issueHead}>
        <Text style={styles.issueTitle}>{issue.description}</Text>
        <Text style={styles.count}>
          {progress.ticked}/{progress.total}
        </Text>
        {canEdit ? <IconButton icon={ListChecks} label={`Edit steps for ${issue.description}`} onPress={() => onEditSteps(issue.id)} /> : null}
      </View>
      {safety ? (
        <View style={styles.safety} accessibilityRole="alert">
          <ShieldAlert size={18} color="#7a2e0e" />
          <Text style={styles.safetyText}>
            <Text style={{ fontWeight: '700' }}>Safety · </Text>
            {safety}
          </Text>
        </View>
      ) : null}
      {review ? (
        <Pressable onPress={() => setStepsOpen(!stepsOpen)} style={styles.fold} accessibilityRole="button">
          <Text style={styles.link}>{stepsOpen ? 'Hide steps' : `Show ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}</Text>
        </Pressable>
      ) : null}
      {(stepsOpen ? steps : []).map((step) => {
        const done = Boolean(step.checkedAt);
        const tickable = mode === 'tick';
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
            style={({ pressed }) => [styles.step, pressed && { backgroundColor: ui.softPress }, mode === 'dimmed' && { opacity: 0.55 }]}
          >
            <View style={[styles.box, done && styles.boxOn]}>{done ? <Check size={16} color="#ffffff" strokeWidth={3} /> : null}</View>
            <Text style={[styles.stepText, done && { color: ui.muted }]}>
              {step.text}
              {step.id === nextId && mode === 'tick' ? <Text style={styles.next}>  Next</Text> : null}
              {tag ? <Text style={styles.tag}>  {tag}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
      {issue.resolutionNote || issue.hoursSpent ? (
        <View style={styles.fixed}>
          <Text style={[type.cap, { fontWeight: '600' }]}>What fixed it</Text>
          <Text style={type.body}>{issue.resolutionNote ?? 'Followed the known fix'}</Text>
          {issue.hoursSpent ? <Text style={type.cap}>{hoursText(issue.hoursSpent)} of work</Text> : null}
        </View>
      ) : null}
      {issue.knowledgeEntry ? (
        <Pressable style={styles.fixRow} onPress={() => fixSheet.current?.open()} accessibilityRole="button">
          <Text style={styles.fixText} numberOfLines={1}>
            <Text style={{ fontWeight: '700' }}>Known fix</Text> · {issue.knowledgeEntry.name ?? 'Open the known fix'}
          </Text>
          <ChevronRight size={18} color={ui.faint} />
        </Pressable>
      ) : null}
      {renderIssueFooter?.(issue)}
      {issue.knowledgeEntry ? (
        <KnowledgeSheet
          ref={fixSheet}
          userId={userId}
          issue={issue}
          plate={ticket.vehiclePlate}
          offline={offline}
          onSuggestChange={() => {
            fixSheet.current?.close();
            onSuggestChange(issue);
          }}
        />
      ) : null}
    </Card>
  );
}

const KnowledgeSheet = ({
  ref,
  userId,
  issue,
  plate,
  offline,
  onSuggestChange,
}: {
  ref: React.Ref<SheetHandle>;
  userId: string;
  issue: TicketIssue;
  plate: string;
  offline: boolean;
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
  return (
    <Sheet ref={ref} snap="80%" title={entry?.name ?? issue.knowledgeEntry?.name ?? 'Known fix'} onClosed={() => setFolded(true)}>
      <LoadOnOpen load={load} />
      {gone ? <Text style={type.body}>This known fix isn&apos;t available</Text> : null}
      {savedAt && offline ? <Text style={type.cap}>Saved on this phone · {new Date(savedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</Text> : null}
      {entry?.safetyNotes ? (
        <View style={styles.safety}>
          <ShieldAlert size={18} color="#7a2e0e" />
          <Text style={styles.safetyText}>
            <Text style={{ fontWeight: '700' }}>Safety · </Text>
            {entry.safetyNotes}
          </Text>
        </View>
      ) : null}
      {entry && entry.parts.length > 0 ? (
        <Block title="Have ready">
          {entry.parts.map((part) => (
            <Text key={part.position} style={type.body}>
              • {part.name}
            </Text>
          ))}
        </Block>
      ) : null}
      {entry ? (
        <Text style={type.cap}>
          {entry.stats.typicalHours != null ? `Usually ${hoursText(entry.stats.typicalHours)} · ` : ''}Seen {entry.stats.seenCount} {entry.stats.seenCount === 1 ? 'time' : 'times'}
        </Text>
      ) : null}
      {entry?.symptoms ? (
        <Block title="What it looks like">
          <Text style={type.body}>{entry.symptoms}</Text>
        </Block>
      ) : null}
      {entry?.repeatVehicles.find((row) => row.plate === plate) ? (
        <Block title="Came back on this truck">
          <Text style={type.body}>
            This fix was needed {entry.repeatVehicles.find((row) => row.plate === plate)!.count} times on {plate}.
          </Text>
        </Block>
      ) : null}
      {entry ? (
        <Block title={`The fix's steps${changed ? ` · ${changed}` : ''}`}>
          {(folded ? entry.steps.slice(0, 3) : entry.steps).map((step) => (
            <Text key={step.position} style={type.body}>
              {step.position}. {step.text}
            </Text>
          ))}
          {entry.steps.length > 3 ? (
            <Pressable onPress={() => setFolded(!folded)} style={{ minHeight: TOUCH, justifyContent: 'center' }} accessibilityRole="button">
              <Text style={styles.link}>{folded ? `Show all ${entry.steps.length} steps` : 'Show fewer'}</Text>
            </Pressable>
          ) : null}
        </Block>
      ) : null}
      {entry ? <Button label="Suggest a change" tone="soft" onPress={onSuggestChange} /> : null}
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
    <View style={{ gap: 4 }}>
      <Text style={[type.cap, { fontWeight: '700', letterSpacing: 0.3 }]}>{title.toUpperCase()}</Text>
      {children}
    </View>
  );
}

function AiRow({ ticketId, offline, onOpenTicket, onRateComment }: { ticketId: string; offline: boolean; onOpenTicket: (id: string) => void; onRateComment: Props['onRateComment'] }) {
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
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
          <Text style={[type.cap, { fontWeight: '600' }]}>
            AI diagnosis{diagnosis ? ` · ${diagnosis.confidence} confidence` : ''}
            {diagnosis?.result.safetyNote ? <Text style={{ color: '#7a2e0e' }}>  Safety</Text> : null}
          </Text>
          <Text style={{ fontWeight: '600', color: ui.ink }} numberOfLines={1}>
            {asking ? 'Asking…' : diagnosis ? diagnosis.result.summary : error ?? 'Ask AI'}
          </Text>
        </View>
        {error ? (
          <Text style={styles.link} onPress={() => void ask()}>
            Retry
          </Text>
        ) : null}
      </Pressable>
      {diagnosis ? <AiSheet
          ref={sheet}
          diagnosis={diagnosis}
          onOpenTicket={onOpenTicket}
          onComment={(helpful, rating) => {
            sheet.current?.close();
            onRateComment(diagnosis.id, helpful, rating);
          }}
        /> : null}
    </>
  );
}

const AiSheet = ({ ref, diagnosis, onOpenTicket, onComment }: { ref: React.Ref<SheetHandle>; diagnosis: Diagnosis; onOpenTicket: (id: string) => void; onComment: (helpful: boolean | null, rating: number) => void }) => {
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [rating, setRating] = useState(0);
  const send = async () => {
    if (helpful === null) return;
    try {
      await rateDiagnosis(diagnosis.id, { helpful, ...(rating ? { rating } : {}) });
      haptic.success();
      showToast('Thanks, that helps the next answer');
    } catch (failure) {
      showToast(isOfflineError(failure) ? 'Rating needs a connection' : vrmsErrorMessage(failure, "The rating wasn't saved"));
    }
  };
  const { result } = diagnosis;
  return (
    <Sheet ref={ref} snap="85%" title="AI diagnosis">
      <Text style={type.body}>{result.summary}</Text>
      <Text style={type.cap}>
        {diagnosis.confidence} confidence · About {hoursText(result.estimatedHours)}
      </Text>
      {result.safetyNote ? (
        <View style={styles.safety}>
          <ShieldAlert size={18} color="#7a2e0e" />
          <Text style={styles.safetyText}>{result.safetyNote}</Text>
        </View>
      ) : null}
      <Block title="Likely causes">
        {result.probableCauses.map((cause) => (
          <Text key={cause} style={type.body}>
            • {cause}
          </Text>
        ))}
      </Block>
      {result.recommendedParts.length > 0 ? (
        <Block title="Parts to have ready">
          {result.recommendedParts.map((part) => (
            <Text key={part.partName} style={type.body}>
              • {part.partName}
            </Text>
          ))}
        </Block>
      ) : null}
      {diagnosis.similar.length > 0 ? (
        <Block title="Similar fleet repairs">
          {diagnosis.similar.map((item) => (
            <Pressable key={item.ticketId} onPress={() => onOpenTicket(item.ticketId)} style={styles.similar} accessibilityRole="button">
              <Text style={{ fontFamily: 'monospace', fontSize: 12, color: ui.mutedStrong }}>{item.repairNumber}</Text>
              <Text style={type.body} numberOfLines={2}>
                {item.description}
              </Text>
            </Pressable>
          ))}
        </Block>
      ) : null}
      <Block title="Was this right?">
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Yes" icon={ThumbsUp} tone={helpful === true ? 'navy' : 'soft'} style={{ flex: 1 }} onPress={() => setHelpful(true)} />
          <Button label="No" icon={ThumbsDown} tone={helpful === false ? 'navy' : 'soft'} style={{ flex: 1 }} onPress={() => setHelpful(false)} />
        </View>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }} accessibilityLabel="Rating out of 5">
          {[1, 2, 3, 4, 5].map((value) => (
            <Pressable key={value} onPress={() => setRating(value)} style={styles.star} accessibilityRole="button" accessibilityLabel={`${value} of 5`}>
              <Text style={{ fontSize: 22, color: value <= rating ? ui.gold : ui.trackerIdle }}>★</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Add a comment" tone="line" style={{ flex: 1 }} onPress={() => onComment(helpful, rating)} />
          <Button label="Send rating" style={{ flex: 1 }} disabled={helpful === null} onPress={() => void send()} />
        </View>
      </Block>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  stack: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  hint: { fontSize: 14, color: ui.mutedStrong, paddingHorizontal: 4 },
  issue: { paddingBottom: 12 },
  issueHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: 8, paddingTop: 8, minHeight: 52 },
  issueTitle: { flex: 1, fontSize: 16, fontWeight: '700', color: ui.ink, lineHeight: 21 },
  count: { fontFamily: 'monospace', fontSize: 13, fontWeight: '600', color: ui.muted },
  safety: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginHorizontal: 12, marginVertical: 6, padding: 12, borderRadius: 12, backgroundColor: '#fff4e5' },
  safetyText: { flex: 1, color: '#7a2e0e', fontSize: 14, lineHeight: 20 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 11, minHeight: TOUCH },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: '#c3c9d6', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  stepText: { flex: 1, fontSize: 15, lineHeight: 20, color: ui.ink, paddingTop: 2 },
  next: { fontSize: 12, fontWeight: '700', color: ui.navy },
  tag: { fontSize: 12, fontWeight: '600', color: ui.mutedStrong },
  fixed: { marginHorizontal: 12, marginTop: 6, padding: 12, borderRadius: 12, backgroundColor: ui.softPress, gap: 2 },
  fixRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginTop: 6, paddingHorizontal: 12, minHeight: TOUCH, borderRadius: 12, backgroundColor: ui.softPress },
  fixText: { flex: 1, fontSize: 14, color: ui.ink },
  link: { color: ui.navy, fontWeight: '700', fontSize: 14 },
  aiRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, backgroundColor: ui.card, minHeight: 64 },
  aiIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  reviewThumb: { width: 88, height: 88, borderRadius: 12, backgroundColor: ui.chip },
  fold: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 16 },
  similar: { paddingVertical: 8, minHeight: TOUCH },
  star: { minWidth: TOUCH - 8, minHeight: TOUCH - 8, alignItems: 'center', justifyContent: 'center' },
});
