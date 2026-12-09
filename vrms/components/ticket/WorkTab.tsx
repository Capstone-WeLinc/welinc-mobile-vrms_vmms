import { AlertTriangle, BookOpen, Check, CheckCircle2, ChevronDown, ChevronUp, CloudOff, History, Lightbulb, ListChecks, Lock } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { issueCategory, issueText } from '../../logic/issueText';
import { fetchKnowledgeEntry } from '../../api/endpoints';
import { hoursText, stepProgress } from '../../logic/myTickets';
import { ago } from '../../logic/format';
import { changedStepsLine, type StepsMode, type SuggestionMark } from '../../logic/ticketRules';
import { readKnowledgeEntry } from '../../repositories/ticketCache';
import type { KnowledgeEntryDetail, TicketDetail, TicketIssue, TicketView } from '../../types';
import { haptic } from '../../ui/feedback';
import { Card, EmptyState, IconButton, SkeletonRows } from '../../ui/primitives';
import { FixedBox } from './pieces';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002, T2e Work (AC-14, AC-17, AC-24): each issue
// with its Safety strip (F3), its steps (tap to tick, a Next marker on the first unticked one),
// an Edit steps icon, and the known fix as a slim row that opens the F1 sheet.

type Props = {
  userId: string;
  ticket: TicketView | TicketDetail;
  mode: StepsMode;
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
};

export function WorkTab(props: Props) {
  const { ticket, mode } = props;
  return (
    <View style={styles.stack}>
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
          <Text style={[type.cap, { flex: 1, minWidth: 0 }]}>{category}</Text>
          {issue.knowledgeEntry ? (
            <Pressable onPress={() => fixSheet.current?.open()} hitSlop={12} style={({ pressed }) => [styles.fixChip, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Known fix: ${issue.knowledgeEntry.name ?? 'open it'}`}>
              <BookOpen size={14} color={ui.navy} strokeWidth={2.2} />
              <Text style={styles.fixChipText} maxFontSizeMultiplier={1.3}>Known fix</Text>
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
            <View style={{ flex: 1, minWidth: 0, paddingTop: 2 }}>
              <Text style={[styles.stepText, done && { color: ui.muted }, isNext && { fontWeight: '600' }]}>{step.text}</Text>
              {isNext || tag ? (
                <View style={styles.pills}>
                  {isNext ? (
                    <Text style={styles.next} maxFontSizeMultiplier={1.3}>
                      NEXT
                    </Text>
                  ) : null}
                  {tag ? (
                    <Text style={styles.tag} maxFontSizeMultiplier={1.3}>
                      {tag}
                    </Text>
                  ) : null}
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
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.calloutTitle, { color: '#4a3000' }]}>Safety</Text>
                <Text style={[styles.calloutText, { color: '#4a3000' }]}>{entry.safetyNotes}</Text>
              </View>
            </View>
          ) : null}
          {repeat ? (
            <View style={[styles.callout, { backgroundColor: ui.lateBg }]}>
              <History size={18} color={ui.lateFg} strokeWidth={2.2} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.calloutTitle, { color: ui.lateFg }]}>Came back on this truck</Text>
                <Text style={[styles.calloutText, { color: ui.ink }]}>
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
            <View style={{ flex: 1, minWidth: 0 }}>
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
                  <Text style={styles.kfNumber} maxFontSizeMultiplier={1.2}>{step.position}</Text>
                  <Text style={[type.body, { flex: 1, minWidth: 0, paddingTop: 3 }]}>{step.text}</Text>
                </View>
              ))}
              {added.map((step) => (
                <View key={step.id} style={styles.kfStep}>
                  <Text style={styles.kfNumber} maxFontSizeMultiplier={1.2}>+</Text>
                  <View style={{ flex: 1, minWidth: 0, paddingTop: 3 }}>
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

const styles = StyleSheet.create({
  stack: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 12, borderRadius: 12, backgroundColor: ui.soft },
  hintText: { fontSize: 14, color: ui.inkSoft },
  issue: { paddingBottom: 12 },
  issueHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: 8, paddingTop: 8, minHeight: 52 },
  issueTitle: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '700', color: ui.ink, lineHeight: 21 },
  count: { fontFamily: 'monospace', fontSize: 13, fontWeight: '600', color: ui.muted },
  safety: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginHorizontal: 12, marginTop: 2, marginBottom: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: ui.soonBg },
  safetyText: { flex: 1, color: '#4a3000', fontSize: 14, lineHeight: 19 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingVertical: 11, minHeight: TOUCH },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  stepText: { fontSize: 15, lineHeight: 20, color: ui.ink },
  boxLocked: { backgroundColor: ui.page, borderColor: '#dde2ea' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  next: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  tag: { fontSize: 11, fontWeight: '600', color: ui.body, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  fixed: { marginHorizontal: 12, marginTop: 6 },
  under: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  fixChip: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 28, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: ui.navyTint },
  fixChipText: { fontSize: 12, fontWeight: '600', color: ui.navy },
  link: { color: ui.navy, fontWeight: '700', fontSize: 14, flexShrink: 1 },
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
