import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { vrmsApi } from '../api/client';
import { automaticDueDate, failureParts, moveDueDate, rejectTransfer, resetDueDate, type AutomaticDuePreview } from '../api/decisions';
import { automaticDueLine, DEFAULT_DUE, dueAtOf, dueBody, dueDateError, DUE_REASONS, dueText, quickDuePicks, type DuePick } from '../logic/chiefActions';
import { dueChip, hoursText } from '../logic/myTickets';
import { useTicket } from '../hooks/useTicket';
import { closeFieldOf, decisionFailure, declinedText } from '../logic/decisions';
import { transferDecided } from '../events';
import { firstName } from '../logic/format';
import { closeBody, closeErrors, closeFormDirty, closeShape, distanceLine, remarksError, returnBody, type CloseErrors, type CloseForm } from '../logic/forms';
import type { RepairsScreenProps } from '../navigation';
import { saveDetail } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showDecisionFailure, showToast } from '../ui/feedback';
import { FormChips, FormError, FormLabel, FormNumber, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { DayTimePicker } from '../ui/DayTimePicker';
import { ErrorLine, SkeletonRows } from '../ui/primitives';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, the chief's typed decisions as full screen forms (AC-28 to AC-30):
// Return with remarks, Verify and close, and turning down a transfer. All three go straight to
// the server, never queued, so they need a connection. Return and close pop back past the review.

const REMARKS_MAX = 500;

async function sendMove(ticketId: string, body: Record<string, unknown>): Promise<TicketDetail> {
  const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/status`, body);
  return data;
}

/** Leaves the form, and the review (with the full ticket opened from it), back to where it was opened. */
function popPastReview(navigation: { getState: () => { index: number; routes: { name: string }[] }; pop: (count: number) => void; goBack: () => void }) {
  const { index, routes } = navigation.getState();
  const review = routes.slice(0, index).findLastIndex((one) => one.name === 'Review');
  if (review >= 1) navigation.pop(index - review + 1);
  else navigation.goBack();
}

/** "Pedro", or "the mechanics" when more than one worked on it. */
function whoWorked(ticket: TicketDetail): string {
  const [one, ...others] = ticket.mechanics;
  return one && others.length === 0 ? firstName(one.name) : 'the mechanics';
}

function Loading({ title, error, onRetry, onCancel }: { title: string; error: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <FormScreen title={title} action={{ label: '…', onPress: () => undefined, disabled: true }} onCancel={onCancel}>
      {error ? <ErrorLine message={error} onRetry={onRetry} /> : <SkeletonRows count={2} />}
    </FormScreen>
  );
}

export function ReturnFormScreen({ navigation, route }: RepairsScreenProps<'ReturnForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  // V2b: the issues marked Not fixed start the note; only a change from that start is a draft
  const start = route.params.remarks ?? '';
  const [remarks, setRemarks] = useState(start);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(remarks.trim() !== start.trim());
  const ticket = state.ticket as TicketDetail | null;
  const error = remarksError(remarks);

  if (!ticket) return <Loading title="Return" error={state.error} onRetry={() => void state.reload()} onCancel={cancel} />;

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
      const detail = await sendMove(ticket.id, returnBody(remarks, ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(`Returned to ${whoWorked(ticket)}`, { description: 'Your note goes with it' });
      done(() => popPastReview(navigation));
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      setFailure(outcome.message);
      if (outcome.kind === 'refresh') void state.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title={`Return to ${whoWorked(ticket)}`} plate={ticket.vehiclePlate} hint="It goes back to their To do with your note." action={{ label: 'Return', onPress: () => void send(), disabled: busy }} onCancel={cancel} guard={guard}>
      <FormLabel text="What still needs doing" />
      <FormText value={remarks} onChange={setRemarks} max={REMARKS_MAX} error={tried ? error : null} autoFocus placeholder="The brake pedal still feels soft" accessibilityLabel="Remarks" />
      <FormError text={failure} />
    </FormScreen>
  );
}

const EMPTY_CLOSE: CloseForm = { outcome: 'REPAIRED', beyondRepairReason: '', estimatedRepairCost: '', closingOdometer: '', partsCost: '', laborCost: '' };

export function VerifyCloseFormScreen({ navigation, route }: RepairsScreenProps<'VerifyCloseForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.hasDetail ? (state.ticket as TicketDetail | null) : null;
  if (!ticket) return <Loading title="Verify and close" error={state.error} onRetry={() => void state.reload()} onCancel={() => navigation.goBack()} />;
  return <VerifyCloseForm navigation={navigation} ticket={ticket} reload={state.reload} />;
}

function VerifyCloseForm({ navigation, ticket, reload }: { navigation: RepairsScreenProps<'VerifyCloseForm'>['navigation']; ticket: TicketDetail; reload: () => Promise<void> }) {
  const { userId, offline } = useVrmsSession();
  const [start] = useState<CloseForm>(() => ({ ...EMPTY_CLOSE, partsCost: ticket.partsCost != null ? String(ticket.partsCost) : '', laborCost: ticket.laborCost != null ? String(ticket.laborCost) : '' }));
  const [form, setForm] = useState<CloseForm>(start);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<CloseErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(closeFormDirty(start, form));

  const shape = closeShape(ticket);
  const opening = ticket.odometerReading ?? 0;
  const errors = { ...closeErrors(form, shape, opening), ...serverErrors };
  const shown = tried ? errors : serverErrors;
  const set = (change: Partial<CloseForm>) => {
    setServerErrors({});
    setForm((current) => ({ ...current, ...change }));
  };
  const total = (Number(form.partsCost.replace(/,/g, '')) || 0) + (Number(form.laborCost.replace(/,/g, '')) || 0);

  const worked = ticket.issues.reduce((sum, issue) => sum + (issue.hoursSpent ?? 0), 0);
  const summary = [ticket.mechanics.map((one) => one.name).join(', '), `${ticket.issues.length} ${ticket.issues.length === 1 ? 'issue' : 'issues'}`, worked > 0 ? hoursText(worked) : '']
    .filter(Boolean)
    .join(' · ');

  const send = async () => {
    setTried(true);
    setFailure(null);
    if (Object.keys(closeErrors(form, shape, opening)).length > 0) return haptic.warning();
    if (offline) {
      haptic.warning();
      return setFailure('Decisions need a connection');
    }
    setBusy(true);
    try {
      const detail = await sendMove(ticket.id, closeBody(form, shape, ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(`${ticket.vehiclePlate} closed`, { description: 'The mechanics get a note' });
      done(() => popPastReview(navigation));
    } catch (caught) {
      const parts = failureParts(caught);
      haptic.warning();
      const field = closeFieldOf(parts.code);
      if (field) {
        setServerErrors({ [field]: parts.message ?? 'Check this reading' });
        return;
      }
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      setFailure(outcome.message);
      if (outcome.kind === 'refresh') void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title="Verify and close" plate={ticket.vehiclePlate} hint={summary} action={{ label: 'Close ticket', onPress: () => void send(), disabled: busy || shape.costs === 'blocked' }} onCancel={cancel} guard={guard}>
      {shape.showsOutcome ? (
        <>
          <FormLabel text="How did it end?" />
          <View style={styles.segment} accessibilityRole="radiogroup">
            {(['REPAIRED', 'BEYOND_REPAIR'] as const).map((outcome) => (
              <Pressable key={outcome} onPress={() => set({ outcome })} hitSlop={{ top: 2, bottom: 2 }} style={[styles.segmentButton, form.outcome === outcome && styles.segmentOn]} accessibilityRole="radio" accessibilityState={{ selected: form.outcome === outcome }}>
                <Text style={[styles.segmentText, form.outcome === outcome && { color: ui.ink }]}>{outcome === 'REPAIRED' ? 'Repaired' : 'Can’t be repaired'}</Text>
              </Pressable>
            ))}
          </View>
          {form.outcome === 'BEYOND_REPAIR' ? (
            <>
              <FormLabel text="Why can’t it be repaired?" />
              <FormText value={form.beyondRepairReason} onChange={(text) => set({ beyondRepairReason: text })} max={REMARKS_MAX} minHeight={100} error={shown.beyondRepairReason} placeholder="What you found, and why fixing it isn’t worth it" accessibilityLabel="Why it can't be repaired" />
              <FormNumber label="Fixing it would cost (optional)" value={form.estimatedRepairCost} onChange={(text) => set({ estimatedRepairCost: text })} error={shown.estimatedRepairCost} prefix="₱" placeholder="0.00" decimal />
              <Text style={type.cap}>So VMMS can weigh it against retiring the truck.</Text>
            </>
          ) : null}
        </>
      ) : null}
      <FormNumber label="Closing odometer" value={form.closingOdometer} onChange={(text) => set({ closingOdometer: text })} error={shown.closingOdometer} suffix="km" autoFocus={!shape.showsOutcome} />
      <Text style={type.cap}>{distanceLine(form.closingOdometer, opening) ?? `It came in at ${opening.toLocaleString('en-US')} km`}. Read it after the road test.</Text>
      {shape.costs === 'edit' ? (
        <>
          <Text style={styles.costHead}>Spent on this job</Text>
          <View style={styles.costs}>
            <View style={styles.cost}>
              <FormNumber label="Parts" value={form.partsCost} onChange={(text) => set({ partsCost: text })} error={shown.partsCost} prefix="₱" placeholder="0.00" decimal />
            </View>
            <View style={styles.cost}>
              <FormNumber label="Labour" value={form.laborCost} onChange={(text) => set({ laborCost: text })} error={shown.laborCost} prefix="₱" placeholder="0.00" decimal />
            </View>
          </View>
          <View style={styles.total}>
            <Text style={type.body}>Total</Text>
            <Text style={styles.totalValue}>₱{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>
          </View>
          <Text style={type.cap}>Costs are needed to close. The admin can split them into parts later.</Text>
        </>
      ) : null}
      {shape.costs === 'blocked' ? <FormError text="Costs are needed to close. Ask the Admin to add them." /> : null}
      {shape.showsOutcome ? (
        <Text style={type.cap}>
          {form.outcome === 'REPAIRED' ? 'The mechanics get a note, and VMMS gets the truck back.' : 'VMMS is asked to retire the truck. It stays Under repair there until VMMS answers.'}
        </Text>
      ) : null}
      <FormError text={failure} />
    </FormScreen>
  );
}

export function RejectTransferFormScreen({ navigation, route }: RepairsScreenProps<'RejectTransferForm'>) {
  const { offline } = useVrmsSession();
  const { requestId, plate, requesterName, ticketId } = route.params;
  const who = requesterName ? firstName(requesterName) : 'the mechanic';
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0);
  const error = remarksError(reason);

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
      await rejectTransfer(requestId, reason);
      const text = declinedText(requesterName ?? null);
      transferDecided({ requestId, ticketId: ticketId ?? '', kind: 'declined', text });
      haptic.success();
      showToast('Transfer declined', { description: text });
      done(() => navigation.goBack());
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      if (outcome.kind === 'refresh') {
        showDecisionFailure(outcome);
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
      title={`Keep it with ${who}`}
      plate={plate}
      hint={`${requesterName ? who : 'The mechanic'} sees your reason on the job.`}
      action={{ label: 'Decline', tone: 'danger', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      <FormLabel text="Why" />
      <FormText value={reason} onChange={setReason} max={REMARKS_MAX} error={tried ? error : null} autoFocus placeholder="Say why" accessibilityLabel="Reason" />
      <FormError text={failure} />
    </FormScreen>
  );
}

export function DueDateFormScreen({ navigation, route }: RepairsScreenProps<'DueDateForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const [now] = useState(() => new Date());
  const [pick, setPick] = useState<DuePick>(DEFAULT_DUE);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Spec 0030, AC-9 (as the web): a date set by hand can go back to the automatic one
  const [mode, setMode] = useState<'manual' | 'automatic'>('manual');
  const [preview, setPreview] = useState<AutomaticDuePreview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const manual = ticket?.dueAtSource === 'MANUAL';
  const ticketId = ticket?.id ?? null;
  useEffect(() => {
    if (!manual || !ticketId || offline) return;
    let current = true;
    automaticDueDate(ticketId).then(
      (value) => current && setPreview(value),
      () => current && setPreviewFailed(true),
    );
    return () => {
      current = false;
    };
  }, [manual, offline, ticketId]);
  const { cancel, done, guard } = useFormExit(reason.trim().length > 0 || mode !== 'manual' || pick.offset !== DEFAULT_DUE.offset || pick.minutes !== DEFAULT_DUE.minutes);

  if (!ticket) return <Loading title="Move due date" error={state.error} onRetry={() => void state.reload()} onCancel={cancel} />;
  const automatic = manual && mode === 'automatic';

  const quick = quickDuePicks(now);
  const quickOn = quick.find((one) => one.pick.offset === pick.offset && one.pick.minutes === pick.minutes)?.id ?? null;
  const at = dueAtOf(pick, now);
  const reasonError = remarksError(reason);
  const atError = dueDateError(at, new Date());
  const chip = dueChip(ticket);

  const send = async () => {
    setTried(true);
    setFailure(null);
    if (reasonError || (!automatic && atError)) return haptic.warning();
    if (offline) {
      haptic.warning();
      return setFailure('Decisions need a connection');
    }
    setBusy(true);
    try {
      const detail = automatic
        ? await resetDueDate(ticket.id, { reason: reason.trim(), lastUpdatedAt: ticket.updatedAt })
        : await moveDueDate(ticket.id, dueBody(at, reason, ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      const saved = detail.dueAt ? new Date(detail.dueAt) : at;
      showToast(automatic ? 'Back to the automatic date' : 'Due date moved', { description: `${ticket.vehiclePlate} now due ${dueText(saved)}` });
      done(() => navigation.goBack());
    } catch (caught) {
      const parts = failureParts(caught);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      setFailure(outcome.message);
      if (outcome.kind === 'refresh') void state.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Move due date"
      plate={ticket.vehiclePlate}
      hint={`${chip ? `${chip.text}. ` : ''}The mechanics see the new date and your reason. The clock keeps running; to pause it while waiting for parts, put the job on hold instead.`}
      action={{ label: automatic ? 'Use automatic date' : 'Save', onPress: () => void send(), disabled: busy }}
      onCancel={cancel}
      guard={guard}
    >
      {manual ? (
        <FormChips
          label="Due date"
          options={[
            { id: 'manual', name: 'Set a date' },
            { id: 'automatic', name: 'Use the automatic date' },
          ]}
          picked={mode}
          onPick={(id) => setMode(id as 'manual' | 'automatic')}
        />
      ) : null}
      {automatic ? (
        <View style={styles.preview}>
          {preview ? (
            <>
              <Text style={type.body}>About {dueText(new Date(preview.dueAt))}</Text>
              <Text style={type.cap}>{automaticDueLine(preview)}</Text>
            </>
          ) : (
            <Text style={type.cap}>
              {previewFailed || offline ? 'The automatic date couldn’t load. You can still save; it is worked out when you do.' : 'Working out the automatic date…'}
            </Text>
          )}
        </View>
      ) : (
        <>
          <FormChips label="Quick picks" options={quick.map((one) => ({ id: one.id, name: one.name }))} picked={quickOn} onPick={(id) => setPick(quick.find((one) => one.id === id)!.pick)} />
          <DayTimePicker pick={pick} now={now} onPick={setPick} />
          <View style={styles.total}>
            <Text style={type.body}>New due date</Text>
            <Text style={[styles.dueValue, atError ? { color: ui.lateFg } : null]}>{dueText(at)}</Text>
          </View>
          {atError ? <FormError text={atError} /> : null}
        </>
      )}
      <FormLabel text="Why" />
      <FormChips label="Common reasons" options={DUE_REASONS.map((one) => ({ id: one, name: one }))} picked={(DUE_REASONS as readonly string[]).includes(reason) ? reason : null} onPick={setReason} />
      <FormText value={reason} onChange={setReason} max={REMARKS_MAX} minHeight={100} error={tried ? reasonError : null} placeholder="Say why it moves" accessibilityLabel="Reason" />
      <FormError text={failure} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  costHead: { fontSize: 15, fontWeight: '600', color: ui.ink, marginTop: 8 },
  costs: { flexDirection: 'row', gap: 10 },
  cost: { flex: 1, minWidth: 0 },
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, minHeight: TOUCH, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: ui.soft },
  dueValue: { fontSize: 16, fontWeight: '700', color: ui.ink },
  preview: { gap: 4, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: ui.hairline },
  totalValue: { fontFamily: 'monospace', fontSize: 16, fontWeight: '700', color: ui.ink },
  segment: { flexDirection: 'row', backgroundColor: ui.chip, borderRadius: 14, padding: 4, minHeight: TOUCH },
  segmentButton: { flex: 1, minHeight: 44, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: ui.card },
  segmentText: { fontSize: 15, fontWeight: '600', color: ui.mutedStrong, textAlign: 'center' },
});
