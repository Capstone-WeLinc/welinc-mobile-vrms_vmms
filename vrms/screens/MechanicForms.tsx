import { ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { queueSuggestion, queueTransferRequest } from '../actions';
import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { rateDiagnosis } from '../api/ticketReads';
import { useTicket } from '../hooks/useTicket';
import { NOTE_MAX, isOtherReason, transferBody, transferNoteError } from '../logic/forms';
import { composerReason, suggestionDraft, SUGGESTION_MAX, SUGGESTION_MIN, type LocalSuggestions } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { FormChips, FormError, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { Button, ErrorLine, SkeletonRows } from '../ui/primitives';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, the mechanic's typed actions as full screen forms (AC-5, AC-21, AC-23):
// Ask for a transfer (the server's reasons as chips; text only for Other), Suggest a known fix,
// and the AI rating comment. Transfer and suggestion go through the outbox like before.

type Option = { id: string; name: string };
type Mechanic = Option & { openCount: number; busy: boolean };

function Loading({ title, error, onRetry, onCancel }: { title: string; error: string | null; onRetry: () => void; onCancel: () => void }) {
  return (
    <FormScreen title={title} action={{ label: '…', onPress: () => undefined, disabled: true }} onCancel={onCancel}>
      {error ? <ErrorLine message={error} onRetry={onRetry} /> : <SkeletonRows count={2} />}
    </FormScreen>
  );
}

export function TransferFormScreen({ navigation, route }: RepairsScreenProps<'TransferForm'>) {
  const { userId, offline } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.ticket as TicketDetail | null;
  const [reasons, setReasons] = useState<Option[] | null>(null);
  const [mechanics, setMechanics] = useState<Mechanic[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [mechanicId, setMechanicId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const { cancel, done } = useFormExit(Boolean(reasonId) || note.trim().length > 0);
  const onTicket = ticket?.mechanics.map((one) => one.id).join(',') ?? '';

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [reasonRows, mechanicRows] = await Promise.all([
        vrmsApi.get<Option[]>('/vrms/lookups/transfer_reason').then((res) => res.data),
        vrmsApi.get<Mechanic[]>('/vrms/mechanics/available').then((res) => res.data).catch(() => [] as Mechanic[]),
      ]);
      const taken = new Set(onTicket.split(','));
      setReasons(reasonRows);
      setMechanics(mechanicRows.filter((row) => !taken.has(row.id)));
    } catch {
      setLoadError("The reasons couldn't load. Try again.");
    }
  }, [onTicket]);

  useEffect(() => {
    // The reasons come from the server; the form loads them once it opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!ticket) return <Loading title="Ask for a transfer" error={state.error} onRetry={() => void state.reload()} onCancel={cancel} />;

  const reasonName = reasons?.find((reason) => reason.id === reasonId)?.name ?? null;
  const other = isOtherReason(reasonName);
  const noteError = transferNoteError(reasonName, note);

  const send = async () => {
    setTried(true);
    if (!reasonId || noteError) return haptic.warning();
    setBusy(true);
    try {
      await queueTransferRequest(userId, ticket.id, transferBody({ reasonId, note, suggestedMechanicId: mechanicId }));
      haptic.success();
      showToast('Transfer asked. The chief decides.');
      done(() => navigation.goBack());
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title="Ask for a transfer"
      plate={ticket.vehiclePlate}
      hint="The chief decides who takes it. You keep it until then."
      action={{ label: 'Send', onPress: () => void send(), disabled: busy || !reasonId }}
      onCancel={cancel}
    >
      <FormLabel text="Why" />
      {loadError ? <ErrorLine message={loadError} onRetry={() => void load()} /> : null}
      {!reasons && !loadError ? <SkeletonRows count={1} /> : null}
      {reasons ? <FormChips options={reasons} picked={reasonId} onPick={setReasonId} label="Why" /> : null}
      {tried && !reasonId ? <FormError text="Pick a reason" /> : null}
      {reasonId ? (
        <>
          <FormLabel text={other ? 'Say why' : 'Note (optional)'} />
          <FormText value={note} onChange={setNote} max={NOTE_MAX} minHeight={100} error={tried ? noteError : null} autoFocus={other} placeholder="Anything the chief should know" accessibilityLabel="Note" />
        </>
      ) : null}
      {mechanics.length > 0 ? (
        <>
          <FormLabel text="Suggest someone (optional)" />
          <FormChips
            options={mechanics.map((mechanic) => ({ id: mechanic.id, name: `${mechanic.name} · ${mechanic.busy ? 'Busy' : mechanic.openCount === 0 ? 'Free' : `${mechanic.openCount} open`}` }))}
            picked={mechanicId}
            onPick={(id) => setMechanicId(mechanicId === id ? null : id)}
            label="Suggest someone"
          />
        </>
      ) : null}
    </FormScreen>
  );
}

export function SuggestFixFormScreen({ navigation, route }: RepairsScreenProps<'SuggestFixForm'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.hasDetail ? (state.ticket as TicketDetail | null) : null;
  const issue = ticket?.issues.find((one) => one.id === route.params.issueId) ?? null;
  if (!ticket || !issue) return <Loading title="Suggest a known fix" error={state.error} onRetry={() => void state.reload()} onCancel={() => navigation.goBack()} />;
  return <SuggestFixForm navigation={navigation} userId={userId} ticket={ticket} issueId={issue.id} permissions={permissions} />;
}

function SuggestFixForm({ navigation, userId, ticket, issueId, permissions }: { navigation: RepairsScreenProps<'SuggestFixForm'>['navigation']; userId: string; ticket: TicketDetail; issueId: string; permissions: ReturnType<typeof useVrmsSession>['permissions'] }) {
  const issue = ticket.issues.find((one) => one.id === issueId)!;
  const [reason] = useState(() => composerReason(issue, permissions));
  const [draft] = useState(() => suggestionDraft(issue, reason, ticket.lastRejection?.remarks ?? null));
  const [body, setBody] = useState(draft);
  const [busy, setBusy] = useState(false);
  const { cancel, done } = useFormExit(body.trim() !== draft.trim());
  const length = body.trim().length;

  const send = async () => {
    if (length < SUGGESTION_MIN) return haptic.warning();
    setBusy(true);
    try {
      await queueSuggestion(userId, ticket.id, { kind: reason.kind, ...(reason.kind === 'CHANGE' ? { entryId: reason.entryId } : {}), repairIssueId: issue.id, body: body.trim() });
      const local = (await readMeta<LocalSuggestions>('vrms_suggestions_local').catch(() => null)) ?? {};
      await writeMeta('vrms_suggestions_local', { ...local, [issue.id]: { state: 'sent', at: new Date().toISOString() } }).catch(() => undefined);
      haptic.success();
      showToast('Suggestion sent to the chief');
      done(() => navigation.goBack());
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title={reason.kind === 'CHANGE' ? 'Suggest a change' : 'Suggest a known fix'}
      plate={ticket.vehiclePlate}
      hint={issue.description}
      action={{ label: 'Send', onPress: () => void send(), disabled: busy || length < SUGGESTION_MIN }}
      onCancel={cancel}
    >
      <FormLabel text="Your suggestion" />
      <FormText value={body} onChange={setBody} max={SUGGESTION_MAX} minHeight={220} autoFocus accessibilityLabel="Your suggestion" />
      <Text style={type.cap}>The chief reviews it before it joins the known fixes.</Text>
    </FormScreen>
  );
}

export function AiRatingFormScreen({ navigation, route }: RepairsScreenProps<'AiRatingForm'>) {
  const { diagnosisId } = route.params;
  const [helpful, setHelpful] = useState<boolean | null>(route.params.helpful ?? null);
  const [rating, setRating] = useState(route.params.rating ?? 0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { cancel, done } = useFormExit(comment.trim().length > 0);

  const send = async () => {
    if (helpful === null) return haptic.warning();
    setBusy(true);
    setFailure(null);
    try {
      await rateDiagnosis(diagnosisId, { helpful, ...(rating ? { rating } : {}), ...(comment.trim() ? { comment: comment.trim() } : {}) });
      haptic.success();
      showToast('Thanks, that helps the next answer');
      done(() => navigation.goBack());
    } catch (caught) {
      haptic.warning();
      setFailure(isOfflineError(caught) ? 'Rating needs a connection' : vrmsErrorMessage(caught, "The rating wasn't saved"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen title="Rate the AI" hint="Your rating and comment help the next answer." action={{ label: 'Send', onPress: () => void send(), disabled: busy || helpful === null }} onCancel={cancel}>
      <FormLabel text="Was it right?" />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button label="Yes" icon={ThumbsUp} tone={helpful === true ? 'navy' : 'soft'} style={{ flex: 1 }} onPress={() => setHelpful(true)} />
        <Button label="No" icon={ThumbsDown} tone={helpful === false ? 'navy' : 'soft'} style={{ flex: 1 }} onPress={() => setHelpful(false)} />
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel="Rating out of 5">
        {[1, 2, 3, 4, 5].map((value) => (
          <Pressable key={value} onPress={() => setRating(value)} style={styles.star} accessibilityRole="button" accessibilityLabel={`${value} of 5`}>
            <Text style={{ fontSize: 26, color: value <= rating ? ui.gold : ui.trackerIdle }}>★</Text>
          </Pressable>
        ))}
      </View>
      <FormLabel text="Comment (optional)" />
      <FormText value={comment} onChange={setComment} max={500} autoFocus placeholder="What was right or missing?" accessibilityLabel="Comment" />
      <FormError text={failure} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  star: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
