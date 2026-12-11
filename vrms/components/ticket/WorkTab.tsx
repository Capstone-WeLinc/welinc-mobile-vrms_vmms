import { AlertTriangle, BookOpen, Check, CheckCircle2, CloudOff, ListChecks, Lock } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { issueCategory, issueText } from '../../logic/issueText';
import { hoursText, stepProgress } from '../../logic/myTickets';
import { ago } from '../../logic/format';
import { type StepsMode, type SuggestionMark } from '../../logic/ticketRules';
import type { TicketDetail, TicketIssue, TicketView } from '../../types';
import { haptic } from '../../ui/feedback';
import { Card, IconButton } from '../../ui/primitives';
import { FixedBox } from './pieces';
import { ICON, TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002, T2e Work (AC-14, AC-17, AC-24): each issue
// with its Safety strip (F3), its steps (tap to tick, a Next marker on the first unticked one),
// an Edit steps icon, and a chip that opens the issue's guide or finds one (spec 0044 AC-45).

type Props = {
  ticket: TicketView | TicketDetail;
  /** Whether the knowledge base is on for this person. */
  guides: boolean;
  onGuide: (issue: TicketIssue) => void;
  mode: StepsMode;
  canEdit: boolean;
  onTick: (issueId: string, stepId: string, checked: boolean) => void;
  onEditSteps: (issueId: string) => void;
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
          <Lock size={ICON.md} color={ui.inkSoft} strokeWidth={ICON.stroke} />
          <Text style={styles.hintText}>Start work to tick steps</Text>
        </View>
      ) : null}
      {ticket.issues.map((issue) => (
        <IssueCard key={issue.id} issue={issue} {...props} />
      ))}
    </View>
  );
}

function IssueCard({ issue, mode, canEdit, onTick, onEditSteps, renderIssueTop, renderIssueFooter, suggestionOf, ticket, guides, onGuide }: Props & { issue: TicketIssue }) {
  const steps = [...issue.steps].sort((a, b) => a.position - b.position);
  const progress = stepProgress({ issues: [issue] });
  const nextId = steps.find((step) => !step.checkedAt)?.id;
  // Spec 0044 AC-45: a linked guide opens, an unlinked issue offers its matches
  const finished = ticket.status === 'CLOSED' || ticket.status === 'CANCELLED';
  const chip = !guides ? null : issue.knowledgeEntry ? 'linked' : finished ? null : 'find';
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
      {category || chip ? (
        <View style={styles.under}>
          <Text style={[type.cap, { flex: 1, minWidth: 0 }]}>{category}</Text>
          {chip ? (
            <Pressable onPress={() => onGuide(issue)} hitSlop={12} style={({ pressed }) => [styles.fixChip, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={chip === 'linked' ? `Guide: ${issue.knowledgeEntry!.name ?? 'open it'}` : `Find a guide for ${issueText(issue.description)}`}>
              <BookOpen size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
              <Text style={styles.fixChipText} maxFontSizeMultiplier={1.3}>{chip === 'linked' ? 'Guide' : 'Find a guide'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {safety ? (
        <View style={styles.safety} accessibilityRole="alert">
          <AlertTriangle size={ICON.md} color={ui.soonFg} strokeWidth={ICON.stroke} />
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
          <FixedBox label={`${issue.resolutionNote ? 'What fixed it' : 'Followed the guide'}${issue.hoursSpent ? ` · ${hoursText(issue.hoursSpent)}` : ''}`} text={issue.resolutionNote} />
        </View>
      ) : null}
      {suggestion ? (
        <View style={{ marginHorizontal: 16, marginTop: 8 }}>
          <SuggestionLine mark={suggestion} sent="Suggested to the knowledge base" />
        </View>
      ) : (
        renderIssueFooter?.(issue)
      )}
    </Card>
  );
}

function SuggestionLine({ mark, sent }: { mark: SuggestionMark; sent: string }) {
  const waiting = mark.state === 'waiting';
  const Icon = waiting ? CloudOff : CheckCircle2;
  const color = waiting ? ui.body : ui.ok;
  return (
    <View style={styles.suggestion}>
      <Icon size={ICON.md} color={color} strokeWidth={ICON.stroke} />
      <Text style={[styles.suggestionText, { color }]}>{mark.state === 'waiting' ? 'Suggestion waiting to send' : `${sent} · ${ago(mark.at)}`}</Text>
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
  suggestion: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  suggestionText: { flex: 1, fontSize: 13, fontWeight: '600' },
});
