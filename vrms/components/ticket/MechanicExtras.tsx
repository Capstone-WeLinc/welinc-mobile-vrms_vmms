import { Lightbulb } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { queueSuggestion, queueTransferRequest } from '../../actions';
import { vrmsApi } from '../../api/client';
import { cachedPermissions } from '../../api/endpoints';
import { NOTE_MAX, transferBody } from '../../logic/forms';
import { suggestionDraft, suggestReason, SUGGESTION_MAX, SUGGESTION_MIN, type LocalSuggestions, type MenuItem, type SuggestReason } from '../../logic/ticketRules';
import { readMeta, writeMeta } from '../../repositories/ticketCache';
import type { TicketDetail, TicketIssue, VrmsPermissions } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, Card } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';
import type { TicketExtras } from '../../screens/RepairTicketScreen';

// VRMS spec 0035 child 0002, the mechanic's extras on the ticket: the transfer sheet X1 (AC-21),
// the Suggest card (AC-23) and the suggestion composer. Both writes go through the outbox.

type Option = { id: string; name: string };
type Mechanic = Option & { openCount: number; busy: boolean };

export function useMechanicExtras(userId: string, offline: boolean): { extras: TicketExtras; sheets: React.ReactNode } {
  const transfer = useRef<SheetHandle>(null);
  const suggest = useRef<SheetHandle>(null);
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [target, setTarget] = useState<{ issue: TicketIssue; reason: SuggestReason } | null>(null);
  const [local, setLocal] = useState<LocalSuggestions>({});
  const [permissions, setPermissions] = useState<VrmsPermissions | null>(null);

  useEffect(() => {
    void readMeta<LocalSuggestions>('vrms_suggestions_local').then((value) => setLocal(value ?? {})).catch(() => undefined);
    void cachedPermissions().then(setPermissions).catch(() => undefined);
  }, []);

  const remember = useCallback(
    (issueId: string, state: 'dismissed' | 'sent') => {
      const next = { ...local, [issueId]: { state, at: new Date().toISOString() } };
      setLocal(next);
      void writeMeta('vrms_suggestions_local', next).catch(() => undefined);
    },
    [local],
  );

  const openSuggest = (issue: TicketIssue, reason: SuggestReason, owner: TicketDetail) => {
    setTicket(owner);
    setTarget({ issue, reason });
    suggest.current?.open();
  };

  const extras: TicketExtras = {
    suggestableIssues: (row) => row.issues.filter((issue) => suggestReason(issue, { permissions, review: false, local })).length,
    onMenu: (item: MenuItem, row: TicketDetail) => {
      if (item === 'transfer') {
        if (offline) return showToast('Asking for a transfer needs a connection to load the reasons');
        setTicket(row);
        transfer.current?.open();
      } else if (item === 'suggest') {
        const issue = row.issues.find((one) => suggestReason(one, { permissions, review: false, local })) ?? row.issues[0];
        if (!issue) return;
        const reason = suggestReason(issue, { permissions, review: false, local }) ?? (issue.knowledgeEntry ? { kind: 'CHANGE' as const, entryId: issue.knowledgeEntry.id, added: [], reworded: [] } : { kind: 'NEW_ENTRY' as const });
        openSuggest(issue, reason, row);
      }
    },
    renderIssueFooter: (issue, row) => {
      const reason = suggestReason(issue, { permissions, review: false, local });
      if (!reason) return null;
      return (
        <Card style={styles.suggestCard}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
            <Lightbulb size={20} color={ui.navy} />
            <Text style={[type.body, { flex: 1 }]}>
              {reason.kind === 'CHANGE' ? 'You changed the known fix’s steps. Share them so the next mechanic gets them?' : 'This keeps coming back across the fleet. Suggest it as a known fix?'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Not now" tone="line" style={{ flex: 1 }} onPress={() => remember(issue.id, 'dismissed')} />
            <Button label="Suggest" tone="navy" style={{ flex: 1 }} onPress={() => openSuggest(issue, reason, row)} />
          </View>
        </Card>
      );
    },
  };

  const sheets = (
    <>
      <TransferSheet sheetRef={transfer} userId={userId} ticket={ticket} />
      <SuggestSheet
        sheetRef={suggest}
        userId={userId}
        ticket={ticket}
        target={target}
        onSent={(issueId) => remember(issueId, 'sent')}
      />
    </>
  );
  return { extras, sheets };
}

function TransferSheet({ sheetRef, userId, ticket }: { sheetRef: React.RefObject<SheetHandle | null>; userId: string; ticket: TicketDetail | null }) {
  const [reasons, setReasons] = useState<Option[] | null>(null);
  const [mechanics, setMechanics] = useState<Mechanic[]>([]);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [mechanicId, setMechanicId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [reasonRows, mechanicRows] = await Promise.all([
        vrmsApi.get<Option[]>('/vrms/lookups/transfer_reason').then((res) => res.data),
        vrmsApi.get<Mechanic[]>('/vrms/mechanics/available').then((res) => res.data).catch(() => []),
      ]);
      setReasons(reasonRows);
      setMechanics(mechanicRows.filter((row) => !ticket?.mechanics.some((one) => one.id === row.id)));
    } catch {
      setError("The reasons couldn't load. Try again.");
    }
  }, [ticket]);

  const send = async () => {
    if (!ticket || !reasonId) return;
    await queueTransferRequest(userId, ticket.id, transferBody({ reasonId, note, suggestedMechanicId: mechanicId }));
    haptic.success();
    showToast('Transfer asked. The chief decides.');
    sheetRef.current?.close();
    setReasonId(null);
    setMechanicId(null);
    setNote('');
  };

  return (
    <Sheet ref={sheetRef} snap="85%" title="Ask for a transfer" onOpened={() => void load()}>
      <Text style={type.cap}>The chief decides who takes {ticket?.vehiclePlate ?? 'this truck'}. You keep it until then.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.label}>WHY</Text>
      <View style={styles.chips}>
        {(reasons ?? []).map((reason) => (
          <Pressable key={reason.id} onPress={() => setReasonId(reason.id)} style={[styles.chip, reasonId === reason.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: reasonId === reason.id }}>
            <Text style={[styles.chipText, reasonId === reason.id && { color: '#ffffff' }]}>{reason.name}</Text>
          </Pressable>
        ))}
      </View>
      {mechanics.length > 0 ? (
        <>
          <Text style={styles.label}>SUGGEST SOMEONE (OPTIONAL)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {mechanics.map((mechanic) => (
              <Pressable key={mechanic.id} onPress={() => setMechanicId(mechanicId === mechanic.id ? null : mechanic.id)} style={[styles.chip, mechanicId === mechanic.id && styles.chipOn]} accessibilityRole="radio" accessibilityState={{ selected: mechanicId === mechanic.id }}>
                <Text style={[styles.chipText, mechanicId === mechanic.id && { color: '#ffffff' }]}>
                  {mechanic.name} · {mechanic.busy ? 'Busy' : mechanic.openCount === 0 ? 'Free' : `${mechanic.openCount} open`}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}
      <Text style={styles.label}>NOTE (OPTIONAL)</Text>
      <TextInput value={note} onChangeText={(text) => setNote(text.slice(0, NOTE_MAX))} multiline placeholder="Anything the chief should know" style={styles.input} />
      <Button label="Ask for a transfer" tone="navy" disabled={!reasonId} onPress={() => void send()} />
    </Sheet>
  );
}

function SuggestSheet({
  sheetRef,
  userId,
  ticket,
  target,
  onSent,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  userId: string;
  ticket: TicketDetail | null;
  target: { issue: TicketIssue; reason: SuggestReason } | null;
  onSent: (issueId: string) => void;
}) {
  const [body, setBody] = useState('');
  const length = body.trim().length;
  const send = async () => {
    if (!ticket || !target) return;
    await queueSuggestion(userId, ticket.id, {
      kind: target.reason.kind,
      ...(target.reason.kind === 'CHANGE' ? { entryId: target.reason.entryId } : {}),
      repairIssueId: target.issue.id,
      body: body.trim(),
    });
    onSent(target.issue.id);
    haptic.success();
    showToast('Suggestion sent to the chief');
    sheetRef.current?.close();
  };
  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      title={target?.reason.kind === 'CHANGE' ? 'Suggest a change' : 'Suggest a known fix'}
      onOpened={() => target && setBody(suggestionDraft(target.issue, target.reason, ticket?.lastRejection?.remarks ?? null))}
    >
      <Text style={type.cap}>{target?.issue.description}</Text>
      <TextInput value={body} onChangeText={(text) => setBody(text.slice(0, SUGGESTION_MAX))} multiline style={[styles.input, { minHeight: 160 }]} accessibilityLabel="Your suggestion" />
      <Text style={type.cap}>
        {length}/{SUGGESTION_MAX}
      </Text>
      <Button label="Suggest" tone="navy" disabled={length < SUGGESTION_MIN} onPress={() => void send()} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  suggestCard: { marginHorizontal: 12, marginTop: 8, padding: 14, gap: 12, backgroundColor: ui.navyTint },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.3, color: ui.muted, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: TOUCH - 4, paddingHorizontal: 14, borderRadius: 999, backgroundColor: ui.chip, justifyContent: 'center' },
  chipOn: { backgroundColor: ui.navy },
  chipText: { fontSize: 14, fontWeight: '600', color: ui.ink },
  input: { minHeight: 72, borderRadius: 14, backgroundColor: ui.chip, padding: 12, fontSize: 15, color: ui.ink, textAlignVertical: 'top' },
  error: { fontSize: 14, color: ui.lateFg, fontWeight: '600' },
});
