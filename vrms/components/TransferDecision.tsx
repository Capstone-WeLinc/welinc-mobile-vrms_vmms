import { ArrowLeftRight, Check, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { approveTransfer, failureParts, fetchRoster } from '../api/decisions';
import { decidedTransfer, onTransferDecided, transferDecided } from '../events';
import { approvedText, decisionFailure, pickOptional, replacementChoices, type RosterRow } from '../logic/decisions';
import { ago, firstName, initials } from '../logic/format';
import { searchByName } from '../logic/forms';
import type { TicketDetail, TransferRequestView } from '../types';
import { haptic, showDecisionFailure, showToast } from '../ui/feedback';
import { Button, Card, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { MechanicSearch } from './MechanicSearch';
import { TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, AC-29: the chief's transfer decision, shared by To check's cards and
// the ticket (a "transfer asked" push opens the ticket, so the decision sits on it too). Decisions
// go straight to the server, never queued; an outcome is told to both places at once.

/** The request being approved: the ticket's detail comes later when the sheet opens from To check. */
export type Deciding = { requestId: string; ticketId: string; plate: string; requesterName: string; detail: TicketDetail | null };

/** Sends the approval, tells To check and the ticket, and says it. Throws what the server refused. */
export async function sendApproval(deciding: Deciding, replacementId: string | null, replacementName: string | null): Promise<void> {
  await approveTransfer(deciding.requestId, replacementId);
  const text = approvedText(deciding.plate, deciding.requesterName, replacementName);
  transferDecided({ requestId: deciding.requestId, ticketId: deciding.ticketId, kind: 'approved', text });
  haptic.success();
  showToast('Transfer approved', { description: text });
}

/** A refused decision: says why; true when the screen should reload (someone else decided). */
export function decisionRefused(error: unknown): boolean {
  const parts = failureParts(error);
  const outcome = decisionFailure(parts.status, parts.code, parts.message);
  haptic.warning();
  showDecisionFailure(outcome);
  return outcome.kind === 'refresh';
}

export function ApproveSheet({
  sheetRef,
  deciding,
  onApprove,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  deciding: Deciding | null;
  onApprove: (replacementMechanicId: string | null, name: string | null) => Promise<void>;
}) {
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const detail = deciding?.detail ?? null;
  const choices = detail && roster ? replacementChoices(roster, detail) : [];
  const optional = detail ? pickOptional(detail) : false;
  const suggestedId = detail?.transferRequest?.suggestedMechanic?.id ?? null;
  const chosen = picked ?? (suggestedId && choices.some((row) => row.mechanicId === suggestedId) ? suggestedId : null);
  const chosenName = choices.find((row) => row.mechanicId === chosen)?.name ?? null;
  const asker = firstName(deciding?.requesterName ?? '');
  // The pick and the asker's suggestion stay on screen whatever is typed
  const shown = searchByName(choices, query, (row) => row.mechanicId === chosen || row.mechanicId === suggestedId);

  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      title={`Who takes over ${deciding?.plate ?? ''}?`}
      onOpened={() => {
        setPicked(null);
        setQuery('');
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
    >
      <Text style={type.cap}>
        {asker} comes off this job. {optional ? 'Pick who takes it, or leave it with the others on it.' : 'Pick who takes it.'}
      </Text>
      {!detail || !roster ? <SkeletonRows count={3} /> : null}
      {detail && roster && choices.length === 0 ? <Text style={type.body}>No one else can take repairs right now.</Text> : null}
      {detail && roster && choices.length > 1 ? <MechanicSearch query={query} onQuery={setQuery} /> : null}
      {query && shown.length === 0 ? <Text style={type.cap}>No one matches “{query.trim()}”</Text> : null}
      <MechanicPicks rows={shown} chosen={chosen} onPick={(id) => setPicked(chosen === id ? null : id)} badge={(row) => (row.mechanicId === suggestedId ? `Suggested by ${asker}` : null)} />
      <Button
        label={chosenName ? `Hand to ${chosenName}` : 'Approve'}
        tone="navy"
        disabled={busy || !detail || (!optional && !chosen)}
        onPress={() => {
          setBusy(true);
          void onApprove(chosen, chosenName).finally(() => setBusy(false));
        }}
      />
    </Sheet>
  );
}

/**
 * The list of mechanics with their load: one pick (radio) for a transfer approval, or several
 * (checkboxes) for the chief's "Who's on this job".
 */
export function MechanicPicks({
  rows,
  chosen,
  onPick,
  badge,
  multi = false,
}: {
  rows: RosterRow[];
  chosen: string | null | ReadonlySet<string>;
  onPick: (mechanicId: string) => void;
  badge?: (row: RosterRow) => string | null;
  multi?: boolean;
}) {
  return (
    <>
      {rows.map((row) => {
        const on = typeof chosen === 'string' || chosen === null ? chosen === row.mechanicId : chosen.has(row.mechanicId);
        const tag = badge?.(row) ?? null;
        return (
          <Pressable key={row.mechanicId} onPress={() => onPick(row.mechanicId)} style={[styles.pick, on && styles.pickOn]} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={multi ? { checked: on } : { selected: on }}>
            {multi ? (
              <View style={[styles.box, on && styles.boxOn]}>{on ? <Check size={15} color="#ffffff" strokeWidth={3} /> : null}</View>
            ) : (
              <View style={[styles.radio, on && { borderColor: ui.navy }]}>{on ? <View style={styles.radioDot} /> : null}</View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.pickName}>
                <Text style={[type.body, { fontWeight: '600', flexShrink: 1 }]} numberOfLines={1}>
                  {row.name}
                </Text>
                {tag ? <Text style={styles.suggested}>{tag}</Text> : null}
              </View>
              <Text style={type.cap}>
                {row.total} open · <Text style={{ fontWeight: '600', color: row.occupied ? ui.soonFg : ui.ok }}>{row.occupied ? 'On a job' : 'Free now'}</Text>
              </Text>
            </View>
          </Pressable>
        );
      })}
    </>
  );
}

/** Who asked and why: the same block on To check's card and the ticket's. */
export function AskerBlock({ requesterName, reason, note, to }: { requesterName: string; reason: string; note: string | null; to?: string | null }) {
  return (
    <>
      <View style={styles.asker}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(requesterName)}</Text>
        </View>
        <Text style={[type.body, { flex: 1 }]}>
          <Text style={{ fontWeight: '700' }}>{requesterName}</Text> asks to hand it over{to ? <Text> to <Text style={{ fontWeight: '700' }}>{to}</Text></Text> : null}
        </Text>
      </View>
      <View style={styles.reason}>
        <Text style={styles.reasonName}>{reason}</Text>
        {note ? <Text style={type.body}>{note}</Text> : null}
      </View>
    </>
  );
}

/**
 * The ticket's request card for someone who can decide (canDecide), with Decline and Approve.
 * Once decided here or on To check, it shows the outcome until the screen closes.
 */
export function TicketTransferDecision({
  ticket,
  offline,
  onDecline,
  onDecided,
}: {
  ticket: TicketDetail;
  offline: boolean;
  onDecline: (request: TransferRequestView) => void;
  /** Reload the ticket (its mechanics changed, or someone else decided first). */
  onDecided: () => void;
}) {
  const request = ticket.transferRequest?.status === 'PENDING' && ticket.transferRequest.canDecide ? ticket.transferRequest : null;
  // The request this screen showed: the server stops sending it once decided
  const [seen, setSeen] = useState<TransferRequestView | null>(request);
  // A new request replaces the one shown (React's adjust-state-while-rendering pattern)
  if (request && request.id !== seen?.id) setSeen(request);
  const [, heard] = useState(0);
  const sheet = useRef<SheetHandle>(null);
  const seenId = seen?.id ?? null;
  const outcome = seenId ? decidedTransfer(seenId) : null;

  useEffect(() => {
    if (!seenId) return undefined;
    return onTransferDecided((decided) => {
      if (decided.requestId === seenId) heard((n) => n + 1);
    });
  }, [seenId]);

  if (outcome && seen) {
    const approved = outcome.kind === 'approved';
    const Icon = approved ? Check : X;
    return (
      <Card style={styles.card}>
        <View style={styles.head}>
          <View style={[styles.icon, { backgroundColor: approved ? '#dcfce7' : ui.soft }]}>
            <Icon size={18} color={approved ? ui.ok : ui.body} strokeWidth={2.4} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title}>{approved ? 'Transfer approved' : 'Transfer declined'}</Text>
            <Text style={type.row}>{outcome.text}</Text>
          </View>
        </View>
      </Card>
    );
  }
  if (!request) return null;

  const deciding: Deciding = { requestId: request.id, ticketId: ticket.id, plate: ticket.vehiclePlate, requesterName: request.requester.name, detail: ticket };
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <ArrowLeftRight size={18} color={ui.navy} strokeWidth={2.2} />
        </View>
        <Text style={[styles.title, { flex: 1 }]}>Transfer asked</Text>
        <Text style={type.cap}>{ago(request.createdAt)}</Text>
      </View>
      <AskerBlock requesterName={request.requester.name} reason={request.reason.name} note={request.note} to={request.suggestedMechanic?.name ?? null} />
      {offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button label="Decline" tone="line" style={{ flex: 1, minHeight: TOUCH }} disabled={offline} onPress={() => onDecline(request)} />
        <Button label="Approve" tone="navy" style={{ flex: 1, minHeight: TOUCH }} disabled={offline} onPress={() => sheet.current?.open()} />
      </View>
      <ApproveSheet
        sheetRef={sheet}
        deciding={deciding}
        onApprove={async (replacement, name) => {
          try {
            await sendApproval(deciding, replacement, name);
            sheet.current?.close();
            onDecided();
          } catch (error) {
            if (decisionRefused(error)) {
              sheet.current?.close();
              onDecided();
            }
          }
        }}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: ui.ink },
  asker: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 11, fontWeight: '700', color: ui.navy },
  reason: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, backgroundColor: ui.softPress, gap: 2 },
  reasonName: { fontSize: 13, fontWeight: '600', color: ui.body },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center' },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: ui.navy },
  pickName: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pick: { minHeight: TOUCH + 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, borderColor: ui.tabLine },
  pickOn: { backgroundColor: ui.soft, borderColor: ui.navy },
  suggested: { fontSize: 12, fontWeight: '600', color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
});
