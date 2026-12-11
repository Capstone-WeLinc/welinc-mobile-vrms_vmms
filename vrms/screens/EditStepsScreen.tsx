import { ArrowDown, ArrowUp, Check, ChevronDown, GripVertical, ListChecks, Plus, Trash2, X } from 'lucide-react-native';

import { useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, type FlatList } from 'react-native';
import { KeyboardAvoidingView, KeyboardStickyView } from 'react-native-keyboard-controller';
import ReorderableList, { reorderItems, useIsActive, useReorderableDrag } from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { issueText } from '../logic/issueText';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { saveChecklist } from '../actions';
import { useTicket } from '../hooks/useTicket';
import { changeCount, checklistPayload, draftFrom, editBase, STEPS_MAX, stepError, tickedLost, type DraftStep, type EditBase } from '../logic/forms';
import { staleStepEdits, waitingStepEdits } from '../logic/refused';
import { canEditSteps } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import type { TicketDetail, TicketStep } from '../types';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { useFormExit } from '../ui/FormScreen';
import { Button, ErrorLine, IconButton, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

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
  const stored = ticket?.issues.find((row) => row.id === issueId) ?? null;
  const latest = stored && editBase(stored, waitingStepEdits(state.waiting, issueId).at(-1));
  // The steps the edit started from: a newer copy loading underneath must not lend its version to
  // an older draft, or the save would overwrite someone else's change unseen
  const [started, setStarted] = useState<EditBase | null>(null);
  const issue = started ?? latest;
  const [draft, setDraft] = useState<DraftStep[] | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const confirm = useRef<SheetHandle>(null);
  const staleSheet = useRef<SheetHandle>(null);
  const list = useRef<FlatList<DraftStep>>(null);
  const steps = useMemo(() => draft ?? (issue ? draftFrom(issue.steps) : []), [draft, issue]);
  const { cancel, done, guard } = useFormExit(
    !saving && Boolean(issue && draft) && changeCount(issue!.steps, steps) > 0,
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
  const update = (next: DraftStep[]) => {
    if (!started) setStarted(issue);
    setDraft(next);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...steps];
    const [row] = next.splice(index, 1);
    next.splice(index + by, 0, row!);
    haptic.tick();
    update(next);
  };

  const add = () => {
    const key = `new-${(nextKey += 1)}`;
    update([...steps, { key, text: '' }]);
    setOpenKey(key);
  };
  const remove = (index: number) => {
    const row = steps[index]!;
    update(steps.filter((one) => one.key !== row.key));
    if (!row.id && !row.text.trim()) return;
    showToast('Step removed', {
      action: {
        label: 'Undo',
        // Put back into the list as it is now, so edits made since stay
        onPress: () => setDraft((now) => (now && !now.some((one) => one.key === row.key) ? [...now.slice(0, index), row, ...now.slice(index)] : now)),
      },
    });
  };

  const save = async () => {
    Keyboard.dismiss();
    setSaving(true);
    setFailure(null);
    try {
      const result = await saveChecklist(userId, ticketId, checklistPayload(issue, steps), !offline);
      // Left while it was sending: a refusal stays on the ticket (its banner or Not applied)
      if (!navigation.isFocused()) return;
      if (result.state === 'refused') {
        // Said here, where the person acted, so it isn't listed on the ticket too
        await state.dismiss(result.row);
        haptic.warning();
        if (staleStepEdits([result.row], issue.id).length > 0) staleSheet.current?.open();
        else setFailure(result.row.last_error ?? 'Your changes weren’t saved.');
        return;
      }
      haptic.success();
      if (result.state === 'saved') showToast('Steps saved');
      else showQueued();
      done(() => navigation.goBack());
    } catch {
      haptic.warning();
      setFailure('Your changes couldn’t be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };
  const editLatest = async () => {
    staleSheet.current?.close();
    await state.reload();
    setStarted(null);
    setDraft(null);
    setOpenKey(null);
    setTried(false);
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
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} pointerEvents={saving ? 'none' : 'auto'}>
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
              <Text style={styles.title}>{issueText(issue.description)}</Text>
              <Text style={type.cap}>
                {ticket.vehiclePlate} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
              </Text>
              {editable ? <Text style={type.cap}>Drag to reorder. Tap a step to reword or remove it.</Text> : <Text style={type.body}>Steps can&apos;t be changed on this ticket now.</Text>}
            </View>
          }
          renderItem={({ item, index }) => (
            <StepRow
              step={item}
              original={issue.steps.find((one) => one.id === item.id)}
              open={openKey === item.key}
              onOpen={() => setOpenKey(openKey === item.key ? null : item.key)}
              index={index}
              count={steps.length}
              editable={editable}
              error={tried || openKey !== item.key ? errors[index] : null}
              onChange={(text) => update(steps.map((row) => (row.key === item.key ? { ...row, text: text.slice(0, 300) } : row)))}
              onMove={(by) => move(index, by)}
              onRemove={() => remove(index)}
              onFocus={() => list.current?.scrollToIndex({ index, viewPosition: 0.2, animated: true })}
            />
          )}
          ListFooterComponent={
            <View style={{ gap: 10, marginTop: 10 }}>
              {editable && steps.length < STEPS_MAX ? (
                <Button label="Add a step" icon={Plus} tone="soft" onPress={add} />
              ) : null}
              {steps.length >= STEPS_MAX ? <Text style={type.cap}>{STEPS_MAX} steps is the most an issue can have.</Text> : null}
              {tried && steps.length === 0 ? <Text style={styles.error}>Keep at least one step</Text> : null}
            </View>
          }
        />
      </KeyboardAvoidingView>
      {editable ? (
        <KeyboardStickyView offset={{ opened: insets.bottom }} style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
          {failure ? <Text style={styles.error}>{failure}</Text> : null}
          <Button label={saving ? 'Saving…' : changes === 0 ? 'No changes yet' : offline ? 'Save on this phone' : `Save ${changes} ${changes === 1 ? 'change' : 'changes'}`} tone="navy" disabled={changes === 0 || saving} onPress={trySave} />
        </KeyboardStickyView>
      ) : null}
      {guard}
      <Sheet ref={staleSheet} title="Someone changed these steps">
        <Text style={type.row}>They were changed while you were editing, so yours weren’t saved. Load the latest steps and make your change again.</Text>
        <Button label="Edit the latest steps" onPress={() => void editLatest()} />
        <Button
          label="Close"
          tone="line"
          onPress={() => {
            staleSheet.current?.close();
            done(() => navigation.goBack());
          }}
        />
      </Sheet>
      <ConfirmSheet
        ref={confirm}
        icon={ListChecks}
        title="Save these changes?"
        body={`${lost} ticked ${lost === 1 ? 'step' : 'steps'} will lose ${lost === 1 ? 'its tick' : 'their ticks'}.`}
        confirmLabel="Save steps"
        busy={saving}
        onConfirm={() => {
          confirm.current?.close();
          void save();
        }}
        onCancel={() => confirm.current?.close()}
      />
    </View>
  );
}

function StepRow({
  step,
  original,
  open,
  onOpen,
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
  original: TicketStep | undefined;
  open: boolean;
  onOpen: () => void;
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
  const edited = Boolean(original) && original!.text.trim() !== step.text.trim();
  const tag = !original || original.origin === 'ADDED' ? 'Added' : edited || original.editedAt ? 'Edited' : null;
  return (
    <View style={[styles.row, index === 0 && styles.rowFirst, index === count - 1 && styles.rowLast, index > 0 && styles.rowLine, active && styles.rowActive]}>
      {editable ? (
        <Pressable onLongPress={drag} delayLongPress={150} hitSlop={{ left: 6, right: 6 }} style={styles.grip} accessibilityRole="button" accessibilityLabel={`Drag step ${index + 1}`} accessibilityHint="Hold, then move up or down">
          <GripVertical size={ICON.lg} color={ui.faint} />
        </Pressable>
      ) : (
        <Text style={styles.number}>{index + 1}</Text>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        {open && editable ? (
          <>
            <TextInput value={step.text} onChangeText={onChange} onFocus={onFocus} autoFocus multiline placeholder="What to do" placeholderTextColor={ui.faint} style={styles.input} accessibilityLabel={`Step ${index + 1}`} />
            <View style={styles.tools}>
              <IconButton icon={ArrowUp} label={`Move step ${index + 1} up`} tone="plain" disabled={index === 0} onPress={() => onMove(-1)} />
              <IconButton icon={ArrowDown} label={`Move step ${index + 1} down`} tone="plain" disabled={index === count - 1} onPress={() => onMove(1)} />
              <IconButton icon={Trash2} label={`Remove step ${index + 1}`} tone="plain" onPress={onRemove} />
              <Pressable onPress={onOpen} style={styles.doneButton} accessibilityRole="button">
                <Text style={styles.doneText}>Done</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <Pressable onPress={onOpen} disabled={!editable} style={styles.closed} accessibilityRole="button" accessibilityLabel={`Step ${index + 1}, ${step.text}`} accessibilityHint="Reword, move or remove it">
            <View style={[styles.box, Boolean(original?.checkedAt) && !edited && styles.boxOn]}>{original?.checkedAt && !edited ? <Check size={12} color="#ffffff" strokeWidth={3.2} /> : null}</View>
            <Text style={[type.body, { flex: 1, minWidth: 0 }]}>{step.text || 'Empty step'}</Text>
            {tag ? (
              <Text style={styles.tag} maxFontSizeMultiplier={1.3}>
                {tag}
              </Text>
            ) : null}
            {editable ? <ChevronDown size={ICON.md} color={ui.faint} /> : null}
          </Pressable>
        )}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </View>
  );
}

function TopBar({ onBack }: { onBack: () => void }) {
  return (
    <View style={styles.topbar}>
      <IconButton icon={X} label="Close" tone="plain" onPress={onBack} />
      <Text style={styles.barTitle}>Edit steps</Text>
      <View style={{ width: TOUCH }} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  topbar: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 8 },
  barTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: ui.ink },
  stack: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  title: { fontSize: 20, fontWeight: '700', color: ui.ink },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingLeft: 6, paddingRight: 4, paddingVertical: 8, backgroundColor: ui.card },
  rowFirst: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  rowLast: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20 },
  rowActive: { borderRadius: 16, shadowColor: '#0f1445', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  grip: { width: 36, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  rowLine: { borderTopWidth: 1, borderTopColor: ui.chip },
  number: { width: 36, textAlign: 'center', paddingTop: 12, fontFamily: 'monospace', fontSize: 13, color: ui.muted },
  input: { minHeight: TOUCH, fontSize: 15, color: ui.ink, padding: 10, borderRadius: 12, borderWidth: 1.5, borderColor: ui.navy, textAlignVertical: 'top' },
  tools: { flexDirection: 'row', alignItems: 'center' },
  doneButton: { marginLeft: 'auto', minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 12 },
  doneText: { fontSize: 14, fontWeight: '600', color: ui.navy },
  closed: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 8 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  tag: { fontSize: 11, fontWeight: '600', color: ui.body, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  error: { fontSize: 13, color: ui.lateFg, fontWeight: '600' },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: ui.card, borderTopWidth: 1, borderTopColor: ui.chip },
});
