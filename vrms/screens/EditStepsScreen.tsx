import { ArrowDown, ArrowUp, ChevronLeft, GripVertical, Plus, Trash2 } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type FlatList } from 'react-native';
import { KeyboardAvoidingView, KeyboardStickyView } from 'react-native-keyboard-controller';
import ReorderableList, { reorderItems, useIsActive, useReorderableDrag } from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { queueChecklist } from '../actions';
import { useTicket } from '../hooks/useTicket';
import { changeCount, checklistPayload, draftFrom, STEPS_MAX, stepError, tickedLost, type DraftStep } from '../logic/forms';
import { canEditSteps } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { useFormExit } from '../ui/FormScreen';
import { Button, ErrorLine, IconButton, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, E2 (AC-22): one issue's steps as a list to reword, add, remove and
// reorder (Move up and Move down; drag comes later). Saving queues one checklist write that
// carries the issue's checklist version, so a change made elsewhere first becomes Not applied.

let nextKey = 0;

export function EditStepsScreen({ navigation, route }: RepairsScreenProps<'EditSteps'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId, issueId } = route.params;
  const state = useTicket(userId, ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const issue = ticket?.issues.find((row) => row.id === issueId) ?? null;
  const [draft, setDraft] = useState<DraftStep[] | null>(null);
  const [tried, setTried] = useState(false);
  const confirm = useRef<SheetHandle>(null);
  const list = useRef<FlatList<DraftStep>>(null);
  const steps = useMemo(() => draft ?? (issue ? draftFrom(issue.steps) : []), [draft, issue]);
  const { cancel, done, guard } = useFormExit(
    Boolean(issue && draft) && changeCount(issue!.steps, steps) > 0,
    'Discard your changes?',
    'Your step changes on this issue won’t be saved.',
  );

  if (!ticket || !issue) {
    return (
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <TopBar onBack={cancel} />
        {state.error ? <ErrorLine message={state.error} onRetry={() => void state.reload()} /> : <SkeletonRows count={4} />}
      </View>
    );
  }

  const editable = canEditSteps(ticket);
  const changes = changeCount(issue.steps, steps);
  const lost = tickedLost(issue.steps, steps);
  const errors = steps.map((step) => stepError(step.text));
  const update = (next: DraftStep[]) => setDraft(next);
  const move = (index: number, by: -1 | 1) => {
    const next = [...steps];
    const [row] = next.splice(index, 1);
    next.splice(index + by, 0, row!);
    haptic.tick();
    update(next);
  };

  const save = async () => {
    await queueChecklist(userId, ticketId, checklistPayload(issue, steps));
    haptic.success();
    showToast(offline ? 'Saved. It sends when you’re back.' : 'Steps saved');
    done(() => navigation.goBack());
  };
  const trySave = () => {
    setTried(true);
    if (errors.some(Boolean) || steps.length === 0) return haptic.warning();
    if (lost > 0) confirm.current?.open();
    else void save();
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <TopBar onBack={cancel} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ReorderableList
          ref={list}
          data={steps}
          keyExtractor={(step) => step.key}
          onReorder={({ from, to }) => {
            haptic.drop();
            update(reorderItems(steps, from, to));
          }}
          dragEnabled={editable}
          // Rows far off screen aren't measured yet; the focused row is always near, so skip the miss
          onScrollToIndexFailed={() => undefined}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.stack}
          ListHeaderComponent={
            <View style={{ gap: 6, marginBottom: 10 }}>
              <Text style={styles.title}>Edit steps</Text>
              <Text style={type.cap}>{issue.description}</Text>
              {editable ? <Text style={type.cap}>Hold the handle to drag a step, or use the arrows.</Text> : <Text style={type.body}>Steps can&apos;t be changed on this ticket now.</Text>}
            </View>
          }
          renderItem={({ item, index }) => (
            <StepRow
              step={item}
              index={index}
              count={steps.length}
              editable={editable}
              error={tried ? errors[index] : null}
              onChange={(text) => update(steps.map((row) => (row.key === item.key ? { ...row, text: text.slice(0, 300) } : row)))}
              onMove={(by) => move(index, by)}
              onRemove={() => update(steps.filter((row) => row.key !== item.key))}
              onFocus={() => list.current?.scrollToIndex({ index, viewPosition: 0.2, animated: true })}
            />
          )}
          ListFooterComponent={
            <View style={{ gap: 10, marginTop: 10 }}>
              {editable && steps.length < STEPS_MAX ? (
                <Button label="Add a step" icon={Plus} tone="soft" onPress={() => update([...steps, { key: `new-${(nextKey += 1)}`, text: '' }])} />
              ) : null}
              {steps.length >= STEPS_MAX ? <Text style={type.cap}>{STEPS_MAX} steps is the most an issue can have.</Text> : null}
              {tried && steps.length === 0 ? <Text style={styles.error}>Keep at least one step</Text> : null}
            </View>
          }
        />
      </KeyboardAvoidingView>
      {editable ? (
        <KeyboardStickyView offset={{ opened: insets.bottom }} style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          <Button label={changes === 0 ? 'No changes' : `Save ${changes} ${changes === 1 ? 'change' : 'changes'}`} tone="navy" disabled={changes === 0} onPress={trySave} />
        </KeyboardStickyView>
      ) : null}
      {guard}
      <Sheet ref={confirm} title="Save these changes?">
        <Text style={type.body}>
          {lost} ticked {lost === 1 ? 'step' : 'steps'} will lose {lost === 1 ? 'its tick' : 'their ticks'}.
        </Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Keep editing" tone="soft" style={{ flex: 1 }} onPress={() => confirm.current?.close()} />
          <Button
            label="Save"
            tone="navy"
            style={{ flex: 1 }}
            onPress={() => {
              confirm.current?.close();
              void save();
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}

function StepRow({
  step,
  index,
  count,
  editable,
  error,
  onChange,
  onMove,
  onRemove,
  onFocus,
}: {
  step: DraftStep;
  index: number;
  count: number;
  editable: boolean;
  error: string | null | undefined;
  onChange: (text: string) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onFocus: () => void;
}) {
  const drag = useReorderableDrag();
  const active = useIsActive();
  return (
    <View style={[styles.row, index === 0 && styles.rowFirst, index === count - 1 && styles.rowLast, index > 0 && styles.rowLine, active && styles.rowActive]}>
      {editable ? (
        <Pressable onLongPress={drag} delayLongPress={150} style={styles.grip} accessibilityRole="button" accessibilityLabel={`Drag step ${index + 1}`} accessibilityHint="Hold, then move up or down">
          <GripVertical size={20} color={ui.faint} />
        </Pressable>
      ) : (
        <Text style={styles.number}>{index + 1}</Text>
      )}
      <View style={{ flex: 1 }}>
        <TextInput value={step.text} editable={editable} onChangeText={onChange} onFocus={onFocus} multiline style={styles.input} accessibilityLabel={`Step ${index + 1}`} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
      {editable ? (
        <View style={styles.tools}>
          <IconButton icon={ArrowUp} label={`Move step ${index + 1} up`} tone="plain" disabled={index === 0} onPress={() => onMove(-1)} />
          <IconButton icon={ArrowDown} label={`Move step ${index + 1} down`} tone="plain" disabled={index === count - 1} onPress={() => onMove(1)} />
          <IconButton icon={Trash2} label={`Remove step ${index + 1}`} tone="plain" onPress={onRemove} />
        </View>
      ) : null}
    </View>
  );
}

function TopBar({ onBack }: { onBack: () => void }) {
  return (
    <View style={styles.topbar}>
      <Pressable onPress={onBack} style={styles.back} accessibilityRole="button" accessibilityLabel="Back to the ticket">
        <ChevronLeft size={24} color={ui.navy} />
        <Text style={styles.backText}>Ticket</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  topbar: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 8 },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, paddingRight: 12 },
  backText: { color: ui.navy, fontWeight: '600', fontSize: 16 },
  stack: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  title: { fontSize: 24, fontWeight: '700', color: ui.ink },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingLeft: 6, paddingRight: 4, paddingVertical: 8, backgroundColor: ui.card },
  rowFirst: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  rowActive: { borderRadius: 16, shadowColor: '#0f1445', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  grip: { width: 36, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  rowLine: { borderTopWidth: 1, borderTopColor: ui.chip },
  number: { width: 36, textAlign: 'center', paddingTop: 12, fontFamily: 'monospace', fontSize: 13, color: ui.muted },
  input: { minHeight: TOUCH, fontSize: 15, color: ui.ink, paddingVertical: 10 },
  tools: { flexDirection: 'row' },
  error: { fontSize: 13, color: ui.lateFg, fontWeight: '600' },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip },
});
