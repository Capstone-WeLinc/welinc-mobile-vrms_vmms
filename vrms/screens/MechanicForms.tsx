import { X } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { issueText } from '../logic/issueText';
import { queueSuggestion, queueTransferRequest } from '../actions';
import { fetchTransferOptions, readTransferOptions, type TransferOptions } from '../api/endpoints';
import { MechanicSearch } from '../components/MechanicSearch';
import { useTicket } from '../hooks/useTicket';
import { NOTE_MAX, isOtherReason, personLoad, rankPeople, rememberPerson, transferBody, transferNoteError, type PickPerson } from '../logic/forms';
import { initials } from '../logic/format';
import { composerReason, suggestionDraft, SUGGESTION_MAX, SUGGESTION_MIN, type LocalSuggestions } from '../logic/ticketRules';
import type { RepairsScreenProps } from '../navigation';
import { readCachedTickets, readMeta, writeMeta } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketDetail } from '../types';
import { haptic, showQueued, showToast } from '../ui/feedback';
import { FormChips, FormError, FormLabel, FormScreen, FormText, useFormExit } from '../ui/FormScreen';
import { ErrorLine, SkeletonRows } from '../ui/primitives';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, the mechanic's typed actions as full screen forms (AC-5, AC-21, AC-23):
// Ask for a transfer (the server's reasons as chips; text only for Other), Suggest a known fix.
// Transfer and suggestion go through the outbox like before.

type Mechanic = PickPerson;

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
  const [reasons, setReasons] = useState<TransferOptions['reasons'] | null>(null);
  const [mechanics, setMechanics] = useState<Mechanic[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [mechanicId, setMechanicId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [coworkers, setCoworkers] = useState<Set<string>>(() => new Set());
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const { cancel, done, guard } = useFormExit(Boolean(reasonId) || note.trim().length > 0);
  const onTicket = ticket?.mechanics.map((one) => one.id).join(',') ?? '';

  const load = useCallback(async () => {
    setLoadError(null);
    const taken = new Set(onTicket.split(','));
    const show = (options: TransferOptions) => {
      setReasons(options.reasons);
      setMechanics(options.people.filter((row) => !taken.has(row.id)));
    };
    // The saved copy first, so the form works offline
    const saved = await readTransferOptions();
    if (saved) show(saved);
    if (offline && saved) return;
    try {
      show(await fetchTransferOptions());
    } catch {
      if (!saved) setLoadError(offline ? 'The reasons need a connection the first time.' : "The reasons couldn't load. Try again.");
    }
  }, [offline, onTicket]);

  useEffect(() => {
    // The reasons come from the server; the form loads them once it opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Likely people first: those suggested before on this phone, then those who share your jobs
  useEffect(() => {
    void readMeta<string[]>('vrms_recent_people').then((ids) => setRecentIds(ids ?? [])).catch(() => undefined);
    void readCachedTickets(userId)
      .then((rows) => setCoworkers(new Set(rows.flatMap(({ ticket }) => (ticket.mechanics ?? []).map((one) => one.id)))))
      .catch(() => undefined);
  }, [userId]);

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
      if (mechanicId) await writeMeta('vrms_recent_people', rememberPerson(recentIds, mechanicId)).catch(() => undefined);
      haptic.success();
      if (offline) showQueued();
      else showToast('Transfer asked', { description: 'The chief decides' });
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
      guard={guard}
    >
      <FormLabel text="Why" />
      {loadError ? <ErrorLine message={loadError} onRetry={() => void load()} /> : null}
      {!reasons && !loadError ? <SkeletonRows count={1} /> : null}
      {reasons ? <FormChips options={reasons} picked={reasonId} onPick={setReasonId} label="Why" /> : null}
      {tried && !reasonId ? <FormError text="Pick a reason." /> : null}
      {reasons ? (
        <>
          <FormLabel text={other ? 'Why (needed for Other)' : 'Note for the chief (optional)'} />
          <FormText value={note} onChange={setNote} max={NOTE_MAX} minHeight={100} error={tried ? noteError : null} placeholder={other ? 'Say why you need to hand it off' : 'What the next mechanic should know'} accessibilityLabel="Note" />
        </>
      ) : null}
      {mechanics.length > 0 ? (
        <PersonPicker
          people={mechanics}
          picked={mechanics.find((one) => one.id === mechanicId) ?? null}
          query={query}
          onQuery={setQuery}
          onPick={(id) => {
            setMechanicId(id);
            setQuery('');
          }}
          recentIds={recentIds}
          coworkers={coworkers}
        />
      ) : null}
    </FormScreen>
  );
}

/** AC-21: Suggest someone, type to search by name or email; likely people first. */
function PersonPicker({
  people,
  picked,
  query,
  onQuery,
  onPick,
  recentIds,
  coworkers,
}: {
  people: Mechanic[];
  picked: Mechanic | null;
  query: string;
  onQuery: (text: string) => void;
  onPick: (id: string | null) => void;
  recentIds: string[];
  coworkers: ReadonlySet<string>;
}) {
  if (picked) {
    return (
      <>
        <FormLabel text="Suggest someone (optional)" />
        <View style={[styles.personRow, styles.personPicked]}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(picked.name)}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.personName}>{picked.name}</Text>
            <Text style={styles.personMeta}>{personLoad(picked)}</Text>
          </View>
          <Pressable onPress={() => onPick(null)} style={styles.clear} accessibilityRole="button" accessibilityLabel={`Remove ${picked.name}`}>
            <X size={ICON.md} color={ui.inkSoft} strokeWidth={ICON.stroke} />
          </Pressable>
        </View>
      </>
    );
  }
  const { searching, rows } = rankPeople(people, query, recentIds, coworkers);
  return (
    <>
      <FormLabel text="Suggest someone (optional)" />
      <MechanicSearch query={query} onQuery={onQuery} />
      <Text style={styles.pickerHead}>{searching ? (rows.length ? 'Matches' : `No one matches “${query.trim()}”`) : 'Suggested'}</Text>
      {rows.length > 0 ? (
        <View style={styles.personList}>
          {rows.map((person, index) => (
            <Pressable
              key={person.id}
              onPress={() => onPick(person.id)}
              style={({ pressed }) => [styles.personRow, index > 0 && styles.personDivider, pressed && { backgroundColor: ui.softPress }]}
              accessibilityRole="button"
              accessibilityLabel={`${person.name}, ${personLoad(person)}`}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initials(person.name)}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.personName}>
                  {person.name}
                </Text>
              </View>
              <Text style={[styles.loadPill, person.busy ? null : styles.loadFree]} maxFontSizeMultiplier={1.3}>
                {personLoad(person)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </>
  );
}

export function SuggestFixFormScreen({ navigation, route }: RepairsScreenProps<'SuggestFixForm'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const state = useTicket(userId, route.params.ticketId, !offline);
  const ticket = state.hasDetail ? (state.ticket as TicketDetail | null) : null;
  const issue = ticket?.issues.find((one) => one.id === route.params.issueId) ?? null;
  if (!ticket || !issue) return <Loading title="Suggest a guide" error={state.error} onRetry={() => void state.reload()} onCancel={() => navigation.goBack()} />;
  return <SuggestFixForm navigation={navigation} offline={offline} userId={userId} ticket={ticket} issueId={issue.id} permissions={permissions} />;
}

function SuggestFixForm({ navigation, offline, userId, ticket, issueId, permissions }: { navigation: RepairsScreenProps<'SuggestFixForm'>['navigation']; offline: boolean; userId: string; ticket: TicketDetail; issueId: string; permissions: ReturnType<typeof useVrmsSession>['permissions'] }) {
  const issue = ticket.issues.find((one) => one.id === issueId)!;
  const [reason] = useState(() => composerReason(issue, permissions));
  const [draft] = useState(() => suggestionDraft(issue, reason, ticket.lastRejection?.remarks ?? null));
  const [body, setBody] = useState(draft);
  const [busy, setBusy] = useState(false);
  const { cancel, done, guard } = useFormExit(body.trim() !== draft.trim());
  const length = body.trim().length;

  const send = async () => {
    if (length < SUGGESTION_MIN) return haptic.warning();
    setBusy(true);
    try {
      await queueSuggestion(userId, ticket.id, { kind: reason.kind, ...(reason.kind === 'CHANGE' ? { entryId: reason.entryId } : {}), repairIssueId: issue.id, body: body.trim() });
      const local = (await readMeta<LocalSuggestions>('vrms_suggestions_local').catch(() => null)) ?? {};
      await writeMeta('vrms_suggestions_local', { ...local, [issue.id]: { state: 'sent', at: new Date().toISOString() } }).catch(() => undefined);
      haptic.success();
      if (offline) showQueued();
      else showToast('Suggestion sent', { description: 'An admin reviews it' });
      done(() => navigation.goBack());
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScreen
      title={reason.kind === 'CHANGE' ? 'Suggest a change' : 'Suggest a guide'}
      plate={ticket.vehiclePlate}
      hint={`Issue · ${issueText(issue.description)}`}
      action={{ label: 'Send', onPress: () => void send(), disabled: busy || length < SUGGESTION_MIN }}
      onCancel={cancel}
      guard={guard}
    >
      <Text style={type.cap}>Written from what you did. Change anything.</Text>
      <FormText value={body} onChange={setBody} max={SUGGESTION_MAX} minHeight={220} autoFocus accessibilityLabel="Your suggestion" />
      <Text style={type.cap}>An admin reviews it before it reaches the knowledge base.</Text>
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  pickerHead: { fontSize: 13, fontWeight: '600', color: ui.muted, marginTop: 4 },
  personList: { borderRadius: 16, backgroundColor: ui.card, overflow: 'hidden' },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 8 },
  personDivider: { borderTopWidth: 1, borderTopColor: ui.hairline },
  personPicked: { borderRadius: 16, backgroundColor: ui.card, paddingRight: 4 },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '700', color: ui.navy },
  personName: { fontSize: 15, fontWeight: '600', color: ui.ink },
  personMeta: { fontSize: 13, color: ui.muted, marginTop: 1 },
  loadPill: { fontSize: 12, fontWeight: '600', color: ui.inkSoft, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  loadFree: { color: ui.ok, backgroundColor: '#e7f4ec' },
  clear: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
