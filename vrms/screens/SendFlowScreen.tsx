import { Check, ChevronLeft, Minus, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTicket } from '../hooks/useTicket';
import { useTicketPhotos } from '../hooks/useTicketPhotos';
import { hoursText, stepProgress } from '../logic/myTickets';
import { phoneMoves } from '../logic/moves';
import { blockedText } from '../logic/ticketRules';
import { sendBody, sendIssueError, stepHours, type SendIssueForm } from '../logic/forms';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { effectiveBlock } from '../sync/overlay';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { Button, Card, ErrorLine, SkeletonRows } from '../ui/primitives';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, S2 (AC-19): Send for verification as its own screen. One card per
// issue ("What fixed it", Followed the known fix, hours), the After photo check, then Send.

const EMPTY: SendIssueForm = { followedKnownFix: false, whatFixedIt: '', hours: null };

export function SendFlowScreen({ navigation, route }: RepairsScreenProps<'SendFlow'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const photos = useTicketPhotos(userId, ticketId, ticket?.workStartedAt ?? null, Boolean(ticket), !offline);
  const [forms, setForms] = useState<Record<string, SendIssueForm>>({});
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!ticket) {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <Header onBack={() => navigation.goBack()} />
        {state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={3} />}
      </View>
    );
  }

  const formOf = (id: string) => forms[id] ?? EMPTY;
  const setForm = (id: string, change: Partial<SendIssueForm>) => setForms((all) => ({ ...all, [id]: { ...formOf(id), ...change } }));
  const errors = Object.fromEntries(ticket.issues.map((issue) => [issue.id, sendIssueError(issue, formOf(issue.id))]));
  const sendMove = phoneMoves(ticket).find((move) => move.to === 'FOR_VERIFICATION');
  const blocked = sendMove ? effectiveBlock(sendMove, state.waiting) : null;
  const progress = stepProgress(ticket);
  const afterCount = photos.after.length;

  const send = async () => {
    setTried(true);
    setError(null);
    if (Object.values(errors).some(Boolean)) {
      haptic.warning();
      return;
    }
    const result = await state.move({ ...sendBody(ticket.issues, forms), lastUpdatedAt: ticket.updatedAt });
    if (!result.ok) {
      haptic.warning();
      setError(result.message);
      return;
    }
    haptic.success();
    showToast(result.waiting ? 'Saved. It sends when you’re back.' : 'Sent for verification');
    navigation.goBack();
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <Header onBack={() => navigation.goBack()} />
      <KeyboardAwareScrollView contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled" bottomOffset={96}>
        <Text style={[type.big, { fontSize: 24, lineHeight: 28, color: ui.ink }]}>Send {ticket.vehiclePlate} for verification</Text>
        <Card style={styles.checks}>
          <CheckLine ok={progress.total === 0 || progress.ticked === progress.total} text={progress.total === 0 ? 'No steps on this ticket' : `${progress.ticked} of ${progress.total} steps ticked`} />
          <CheckLine ok={afterCount > 0} text={afterCount > 0 ? `${afterCount} After ${afterCount === 1 ? 'photo' : 'photos'}` : 'No After photo yet'} />
        </Card>
        {ticket.issues.map((issue) => {
          const form = formOf(issue.id);
          const shownError = tried ? errors[issue.id] : null;
          return (
            <Card key={issue.id} style={styles.issue}>
              <Text style={type.h2}>{issue.description}</Text>
              {issue.knowledgeEntry ? (
                <View style={styles.toggle}>
                  <Text style={[type.body, { flex: 1 }]}>Followed the known fix</Text>
                  <Switch value={form.followedKnownFix} onValueChange={(value) => setForm(issue.id, { followedKnownFix: value })} trackColor={{ true: ui.navy }} accessibilityLabel="Followed the known fix" />
                </View>
              ) : null}
              <Text style={type.cap}>What fixed it{issue.knowledgeEntry && form.followedKnownFix ? ' (optional)' : ''}</Text>
              <TextInput
                value={form.whatFixedIt}
                onChangeText={(text) => setForm(issue.id, { whatFixedIt: text.slice(0, 500) })}
                placeholder="Replaced the worn pads and skimmed the discs"
                multiline
                style={[styles.input, shownError && { borderColor: ui.lateFg }]}
                accessibilityLabel={`What fixed ${issue.description}`}
              />
              {shownError ? <Text style={styles.error}>{shownError}</Text> : null}
              <Text style={type.cap}>Hours spent (optional)</Text>
              <View style={styles.stepper}>
                <Pressable onPress={() => setForm(issue.id, { hours: stepHours(form.hours, -1) })} style={styles.stepButton} accessibilityRole="button" accessibilityLabel="Less time">
                  <Minus size={20} color={ui.navy} />
                </Pressable>
                <Text style={styles.hours}>{form.hours == null ? '—' : hoursText(form.hours)}</Text>
                <Pressable onPress={() => setForm(issue.id, { hours: stepHours(form.hours, 1) })} style={styles.stepButton} accessibilityRole="button" accessibilityLabel="More time">
                  <Plus size={20} color={ui.navy} />
                </Pressable>
              </View>
            </Card>
          );
        })}
      </KeyboardAwareScrollView>
      <KeyboardStickyView offset={{ opened: insets.bottom }} style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
        {blockedText(blocked) ? <Text style={styles.note}>{blockedText(blocked)}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button label={ticket.lastRejection ? 'Send for verification again' : 'Send for verification'} tone="navy" disabled={Boolean(blocked) || state.moving || !sendMove} onPress={() => void send()} />
      </KeyboardStickyView>
    </View>
  );
}

function Header({ onBack }: { onBack: () => void }) {
  return (
    <View style={styles.topbar}>
      <Pressable onPress={onBack} style={styles.back} accessibilityRole="button" accessibilityLabel="Back to the ticket">
        <ChevronLeft size={24} color={ui.navy} />
        <Text style={styles.backText}>Ticket</Text>
      </Pressable>
    </View>
  );
}

function CheckLine({ ok, text }: { ok: boolean; text: string }) {
  return (
    <View style={styles.checkLine}>
      <View style={[styles.dot, ok ? { backgroundColor: ui.navy } : { backgroundColor: ui.soonBg }]}>{ok ? <Check size={14} color="#ffffff" strokeWidth={3} /> : null}</View>
      <Text style={[type.body, !ok && { color: ui.soonFg }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  topbar: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 8 },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: '600', fontSize: 16 },
  stack: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  checks: { padding: 14, gap: 8 },
  checkLine: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 28 },
  dot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  issue: { padding: 16, gap: 8 },
  toggle: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH },
  input: { minHeight: 88, borderRadius: 14, borderWidth: 1, borderColor: 'transparent', backgroundColor: ui.chip, padding: 12, fontSize: 15, color: ui.ink, textAlignVertical: 'top' },
  error: { fontSize: 14, color: ui.lateFg, fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepButton: { width: TOUCH, height: TOUCH, borderRadius: 14, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  hours: { minWidth: 72, textAlign: 'center', fontSize: 16, fontWeight: '600', color: ui.ink },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip, gap: 8 },
  note: { fontSize: 14, color: ui.body },
});
