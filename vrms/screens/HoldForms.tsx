import { Plus, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { failureParts } from '../api/decisions';
import { fetchHoldReasons, readHoldReasons } from '../api/endpoints';
import { rejectHold } from '../api/holds';
import { useTicket, type HoldKind } from '../hooks/useTicket';
import { dueText, type DuePick } from '../logic/chiefActions';
import {
  HOLD_NOTE_MAX,
  HOLD_QUICK_PICKS,
  HOLD_REASON_MAX,
  PART_NAME_MAX,
  PART_SUPPLIER_MAX,
  detailHold,
  expectedAtError,
  expectedAtOf,
  holdDecisionFailure,
  holdNoteError,
  holdReasonError,
  holdStartBody,
  needsNote,
  needsParts,
  partRowError,
  reasonCode,
  type HoldPartDraft,
  type HoldReasonOption,
} from '../logic/hold';
import { hasKey } from '../logic/permissions';
import { moveDoneText } from '../logic/moves';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { DayTimePicker } from '../ui/DayTimePicker';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { FormChips, FormError, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { ErrorLine, SkeletonRows } from '../ui/primitives';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0049, AC-22: Put on hold and Change date, full screen forms like Ask for a transfer.
// Both go through the outbox, so they work offline and replay with the phone's time.

const PICK_DATE = 'pick';

function Loading({ title, error, onRetry, onCancel }: { title: string; error: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <FormScreen title={title} action={{ label: '…', onPress: () => undefined, disabled: true }} onCancel={onCancel}>
      {error ? <ErrorLine message={error} onRetry={onRetry} /> : <SkeletonRows count={2} />}
    </FormScreen>
  );
}

/** Quick picks, Pick a date (the calendar), and the date it comes to. */
function BackDate({ pick, onPick, now, error }: { pick: DuePick | null; onPick: (pick: DuePick) => void; now: Date; error: string | null }) {
  const [calendar, setCalendar] = useState(false);
  const quickOn = calendar ? PICK_DATE : (HOLD_QUICK_PICKS.find((one) => pick && one.pick.offset === pick.offset && one.pick.minutes === pick.minutes)?.id ?? null);
  const options = [...HOLD_QUICK_PICKS.map((one) => ({ id: one.id, name: one.name })), { id: PICK_DATE, name: 'Pick a date' }];
  return (
    <>
      <FormChips
        label="When work can go on"
        options={options}
        picked={quickOn}
        onPick={(id) => {
          if (id === PICK_DATE) {
            setCalendar(true);
            if (!pick) onPick(HOLD_QUICK_PICKS[0]!.pick);
            return;
          }
          setCalendar(false);
          onPick(HOLD_QUICK_PICKS.find((one) => one.id === id)!.pick);
        }}
      />
      {calendar && pick ? <DayTimePicker pick={pick} now={now} onPick={onPick} /> : null}
      {pick ? (
        <View style={styles.total}>
          <Text style={type.body}>Back to work</Text>
          <Text style={[styles.value, error ? { color: ui.lateFg } : null]}>{dueText(expectedAtOf(pick, now))}</Text>
        </View>
      ) : null}
      <FormError text={error} />
    </>
  );
}

let partKey = 0;
const newPart = (): HoldPartDraft => {
  partKey += 1;
  return { key: `p${partKey}`, name: '', quantity: '1', supplier: '' };
};

function PartRows({ rows, onChange, tried }: { rows: HoldPartDraft[]; onChange: (rows: HoldPartDraft[]) => void; tried: boolean }) {
  const set = (key: string, change: Partial<HoldPartDraft>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  return (
    <View style={{ gap: 10 }}>
      {rows.map((row, index) => {
        const error = tried ? partRowError(row) : null;
        return (
          <View key={row.key} style={[styles.part, error ? { borderColor: ui.lateFg } : null]}>
            <View style={styles.partTop}>
              <TextInput value={row.name} onChangeText={(name) => set(row.key, { name: name.slice(0, PART_NAME_MAX) })} placeholder="Part name" placeholderTextColor={ui.faint} style={[styles.input, { flex: 1 }]} accessibilityLabel={`Part ${index + 1} name`} />
              <TextInput value={row.quantity} onChangeText={(quantity) => set(row.key, { quantity: quantity.replace(/\D/g, '').slice(0, 3) })} keyboardType="number-pad" style={[styles.input, styles.qty]} accessibilityLabel={`Part ${index + 1} quantity`} />
              {rows.length > 1 ? (
                <Pressable onPress={() => onChange(rows.filter((one) => one.key !== row.key))} style={styles.remove} accessibilityRole="button" accessibilityLabel={`Remove part ${index + 1}`} hitSlop={4}>
                  <Trash2 size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} />
                </Pressable>
              ) : null}
            </View>
            <TextInput value={row.supplier} onChangeText={(supplier) => set(row.key, { supplier: supplier.slice(0, PART_SUPPLIER_MAX) })} placeholder="Supplier (optional)" placeholderTextColor={ui.faint} style={styles.input} accessibilityLabel={`Part ${index + 1} supplier`} />
            <FormError text={error} />
          </View>
        );
      })}
      <Pressable onPress={() => onChange([...rows, newPart()])} style={styles.add} accessibilityRole="button">
        <Plus size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
        <Text style={styles.addText}>Add a part</Text>
      </Pressable>
    </View>
  );
}

/** How a hold action ends on its form: toast and back, or the refusal on the form. */
async function sendHold(
  state: ReturnType<typeof useTicket>,
  ticket: TicketDetail,
  kind: HoldKind,
  body: Record<string, unknown>,
  setFailure: (text: string | null) => void,
  toast: { title: string; sub?: string },
): Promise<boolean> {
  const result = await state.move({ ...body, lastUpdatedAt: ticket.updatedAt }, kind);
  if (!result.ok) {
    haptic.warning();
    setFailure(result.message);
    return false;
  }
  haptic.success();
  if (result.waiting) showQueued();
  else showToast(toast.title, toast.sub ? { description: toast.sub } : undefined);
  return true;
}

export function HoldFormScreen({ navigation, route }: RepairsScreenProps<'HoldForm'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const [now] = useState(() => new Date());
  const [reasons, setReasons] = useState<HoldReasonOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [pick, setPick] = useState<DuePick | null>(null);
  const [parts, setParts] = useState<HoldPartDraft[]>(() => [newPart()]);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sent = useRef(false);
  const { cancel, done, guard } = useFormExit(Boolean(reasonId) || note.trim().length > 0 || parts.some((row) => row.name.trim()));

  const load = useCallback(async () => {
    setLoadError(null);
    // The saved copy first, so the form works offline
    const saved = await readHoldReasons();
    if (saved) setReasons(saved.reasons);
    if (offline && saved) return;
    try {
      setReasons((await fetchHoldReasons()).reasons);
    } catch {
      if (!saved) setLoadError(offline ? 'The reasons need a connection the first time.' : "The reasons couldn't load. Try again.");
    }
  }, [offline]);

  useEffect(() => {
    // The reasons come from the server; the form loads them once it opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!ticket) return <Loading title="Put on hold" error={state.error} onRetry={() => void state.reload()} onCancel={cancel} />;

  const reason = reasons?.find((one) => one.id === reasonId) ?? null;
  const code = reasonCode(reason);
  const expectedAt = pick ? expectedAtOf(pick, now) : null;
  const dateError = expectedAtError(expectedAt, new Date());
  const noteError = holdNoteError(code, note);
  const partsError = needsParts(code) && parts.some((row) => partRowError(row));

  const send = async () => {
    if (sent.current) return;
    setTried(true);
    setFailure(null);
    if (!reason || dateError || noteError || partsError) return haptic.warning();
    setBusy(true);
    try {
      const body = {
        ...holdStartBody({ reasonId: reason.id, code, note, expectedAt: expectedAt!, parts, at: new Date() }),
        shown: { reasonName: reason.name, reasonCode: code, approver: hasKey(permissions, 'ticket.hold.approve') },
      };
      const ok = await sendHold(state, ticket, 'hold.start', body, setFailure, moveDoneText('IN_PROGRESS', 'ON_HOLD'));
      if (ok) {
        sent.current = true;
        done(() => navigation.goBack());
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Put on hold"
      plate={ticket.vehiclePlate}
      hint="The clock stops and the due date waits for the hold. The chief confirms it."
      action={{ label: 'Put on hold', onPress: () => void send(), disabled: busy || !reasonId }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="Why" />
      {loadError ? <ErrorLine message={loadError} onRetry={() => void load()} /> : null}
      {!reasons && !loadError ? <SkeletonRows count={1} /> : null}
      {reasons ? <FormChips options={reasons.map((one) => ({ id: one.id, name: one.name }))} picked={reasonId} onPick={setReasonId} label="Why" /> : null}
      {tried && !reasonId ? <FormError text="Pick a reason." /> : null}
      <FormLabel text="Back to work" />
      <BackDate pick={pick} onPick={setPick} now={now} error={tried ? dateError : null} />
      {needsParts(code) ? (
        <>
          <FormLabel text="Parts you're waiting for" />
          <PartRows rows={parts} onChange={setParts} tried={tried} />
        </>
      ) : null}
      {reasons ? (
        <>
          <FormLabel text={needsNote(code) ? 'Why (needed for Other)' : 'Note (optional)'} />
          <FormText value={note} onChange={setNote} max={HOLD_NOTE_MAX} minHeight={90} error={tried ? noteError : null} placeholder={needsNote(code) ? 'Say why the job stops' : 'What the chief should know'} accessibilityLabel="Note" />
        </>
      ) : null}
      <FormError text={failure} />
    </FormScreen>
  );
}

export function HoldDateFormScreen({ navigation, route }: RepairsScreenProps<'HoldDateForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const [now] = useState(() => new Date());
  const [pick, setPick] = useState<DuePick | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sent = useRef(false);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0 || pick !== null);

  if (!ticket) return <Loading title="Change date" error={state.error} onRetry={() => void state.reload()} onCancel={cancel} />;

  const hold = detailHold(ticket);
  const expectedAt = pick ? expectedAtOf(pick, now) : null;
  // AC-13: the new date is checked against the hold's start, like the start's
  const start = hold ? new Date(hold.startedAt) : new Date();
  const dateError = expectedAtError(expectedAt, new Date()) ?? expectedAtError(expectedAt, start);
  const reasonError = holdReasonError(reason);

  const send = async () => {
    if (sent.current) return;
    setTried(true);
    setFailure(null);
    if (dateError || reasonError) return haptic.warning();
    setBusy(true);
    try {
      const body = { expectedAt: expectedAt!.toISOString(), reason: reason.trim(), clockAt: new Date().toISOString() };
      const ok = await sendHold(state, ticket, 'hold.date', body, setFailure, { title: 'Back date changed', sub: `${ticket.vehiclePlate} back ${dueText(expectedAt!)}` });
      if (ok) {
        sent.current = true;
        done(() => navigation.goBack());
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Change date"
      plate={ticket.vehiclePlate}
      hint={hold ? `Back ${dueText(new Date(hold.expectedAt))} now. The due date moves with it.` : 'The due date moves with it.'}
      action={{ label: 'Save', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="Back to work" />
      <BackDate pick={pick} onPick={setPick} now={now} error={tried ? dateError : null} />
      <FormLabel text="Why it moves" />
      <FormText value={reason} onChange={setReason} max={HOLD_REASON_MAX} minHeight={90} error={tried ? reasonError : null} placeholder="The supplier moved the delivery" accessibilityLabel="Why it moves" />
      <FormError text={failure} />
    </FormScreen>
  );
}

/**
 * AC-9 and AC-23: Reject a hold, with its reason. Online only; the ticket is read just before for
 * a fresh `updatedAt`. An open hold goes back to In progress, an ended one keeps its status.
 */
export function RejectHoldFormScreen({ navigation, route }: RepairsScreenProps<'RejectHoldForm'>) {
  const { userId, offline } = useVrmsSession();
  const { ticketId, holdId, plate } = route.params;
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0);
  const error = holdReasonError(reason);

  const send = async () => {
    setTried(true);
    if (error) return haptic.warning();
    if (offline) {
      haptic.warning();
      return setFailure('Decisions need a connection');
    }
    setBusy(true);
    setFailure(null);
    try {
      const { data: current } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${ticketId}`);
      const detail = await rejectHold(ticketId, holdId, { reason, lastUpdatedAt: current.updatedAt });
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast('Hold rejected', { description: detail.status === 'IN_PROGRESS' ? `${plate} is back In progress` : 'The mechanic sees your reason' });
      done(() => navigation.goBack());
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = holdDecisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      if (outcome.kind === 'refresh') {
        showToast(outcome.message, { kind: 'err' });
        done(() => navigation.goBack());
        return;
      }
      setFailure(outcome.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Reject the hold"
      plate={plate}
      hint="The mechanic sees your reason. An open hold goes back to In progress."
      action={{ label: 'Reject', tone: 'danger', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="Why" />
      <FormText value={reason} onChange={setReason} max={HOLD_REASON_MAX} error={tried ? error : null} autoFocus placeholder="Say why the job goes on" accessibilityLabel="Reason" />
      <FormError text={failure} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, minHeight: TOUCH, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: ui.soft },
  value: { fontSize: 16, fontWeight: '700', color: ui.ink },
  part: { gap: 8, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: ui.trackerIdle, backgroundColor: ui.card },
  partTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { minHeight: TOUCH, borderRadius: 10, borderWidth: 1, borderColor: ui.trackerIdle, paddingHorizontal: 12, fontSize: 16, color: ui.ink, backgroundColor: ui.page },
  qty: { width: 64, textAlign: 'center', fontFamily: 'monospace' },
  remove: { minHeight: TOUCH, minWidth: TOUCH, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, paddingHorizontal: 4, alignSelf: 'flex-start' },
  addText: { fontSize: 15, fontWeight: '600', color: ui.navy },
});
