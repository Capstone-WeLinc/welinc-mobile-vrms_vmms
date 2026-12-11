import { ArrowLeftRight, Check, ChevronRight, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { issueText } from '../logic/issueText';
import { approveTransfer, failureParts, fetchRoster } from '../api/decisions';
import { decidedTransfer, onTransferDecided, transferDecided } from '../events';
import { approvedText, decisionFailure, pickOptional, replacementChoices, type RosterRow } from '../logic/decisions';
import { ago, firstName, initials } from '../logic/format';
import { searchByName } from '../logic/forms';
import type { TicketDetail, TransferRequestView } from '../types';
import { haptic, showDecisionFailure, showToast } from '../ui/feedback';
import { Button, Card, Plate, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { MechanicSearch } from './MechanicSearch';
import { ICON, TOUCH, type, ui } from '../ui/tokens';

// VRMS spec 0035 child 0002, AC-29: the chief's transfer decision, shared by To check's rows and
// the ticket (a "transfer asked" push opens the ticket, so the decision sits on it too). Decisions
// go straight to the server, never queued; an outcome is told to both places at once.

/** The request being decided: the ticket's detail comes later when the sheet opens from To check. */
export type Deciding = {
  requestId: string;
  ticketId: string;
  plate: string;
  requesterName: string;
  reason: string;
  note: string | null;
  createdAt: string;
  detail: TicketDetail | null;
};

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

/**
 * D3 X2: the one sheet that decides a transfer request, from To check's row or the ticket's
 * banner. It shows the request (who, why, the note), who takes over (the asker's suggestion
 * picked first) and Decline / Hand to <name>. `onOpenTicket` adds the Open ticket link (To check).
 */
export function DecideSheet({
  sheetRef,
  deciding,
  offline,
  onApprove,
  onDecline,
  onOpenTicket,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  deciding: Deciding | null;
  offline: boolean;
  onApprove: (replacementMechanicId: string | null, name: string | null) => Promise<void>;
  onDecline: (deciding: Deciding) => void;
  onOpenTicket?: (deciding: Deciding) => void;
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
  // The pick and the asker's suggestion stay on screen whatever is typed
  const shown = searchByName(choices, query, (row) => row.mechanicId === chosen || row.mechanicId === suggestedId);

  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      onOpened={() => {
        setPicked(null);
        setQuery('');
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
      footer={
        deciding ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Decline" tone="line" style={{ minWidth: 104, minHeight: TOUCH }} disabled={busy || offline} onPress={() => onDecline(deciding)} />
            <Button
              label={chosenName ? `Hand to ${firstName(chosenName)}` : 'Approve'}
              tone="navy"
              icon={Check}
              style={{ flex: 1, minHeight: TOUCH }}
              disabled={busy || offline || !detail || (!optional && !chosen)}
              onPress={() => {
                setBusy(true);
                void onApprove(chosen, chosenName).finally(() => setBusy(false));
              }}
            />
          </View>
        ) : null
      }
    >
      {deciding ? (
        <>
          <View style={styles.sheetTop}>
            <Plate plate={deciding.plate} size={20} />
            <Text style={[type.cap, { marginLeft: 'auto' }]}>{ago(deciding.createdAt)}</Text>
          </View>
          <View style={styles.jobLine}>
            <Text style={[type.body, { flex: 1, minWidth: 0, color: ui.body }]} numberOfLines={2}>
              {issueText(detail?.issueDescription ?? ' ')}
            </Text>
            {onOpenTicket ? (
              <Pressable onPress={() => onOpenTicket(deciding)} hitSlop={8} style={styles.openLink} accessibilityRole="link" accessibilityLabel={`Open ticket ${deciding.plate}`}>
                <Text style={styles.openText}>Open ticket</Text>
                <ChevronRight size={ICON.md} color={ui.navy} strokeWidth={ICON.stroke} />
              </Pressable>
            ) : null}
          </View>
          <AskerBlock requesterName={deciding.requesterName} reason={deciding.reason} note={deciding.note} />
          <Text style={styles.label}>Who takes over</Text>
          {!detail || !roster ? <SkeletonRows count={3} /> : null}
          {detail && roster && choices.length === 0 ? <Text style={type.body}>No one else can take repairs right now.</Text> : null}
          {detail && roster && optional && choices.length > 0 ? <Text style={type.cap}>Pick who takes it, or leave it with the others on it.</Text> : null}
          {detail && roster && choices.length > 1 ? <MechanicSearch query={query} onQuery={setQuery} /> : null}
          {query && shown.length === 0 ? <Text style={type.cap}>No one matches “{query.trim()}”</Text> : null}
          <MechanicPicks rows={shown} chosen={chosen} onPick={(id) => setPicked(chosen === id ? null : id)} badge={(row) => (row.mechanicId === suggestedId ? 'Suggested' : null)} />
          {offline ? <Text style={type.cap}>Decisions need a connection</Text> : null}
        </>
      ) : null}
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
                <Text style={[type.body, { fontWeight: '600', flexShrink: 1 }]}>
                  {row.name}
                </Text>
                {tag ? (
                  <Text style={styles.suggested} maxFontSizeMultiplier={1.3}>
                    {tag}
                  </Text>
                ) : null}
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

/** Who asked and why, in the decide sheet. */
export function AskerBlock({ requesterName, reason, note }: { requesterName: string; reason: string; note: string | null }) {
  return (
    <View style={styles.asker}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(requesterName)}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={[type.body, { fontWeight: '700' }]}>{requesterName}</Text>
        <View style={{ flexDirection: 'row' }}>
          <Text style={styles.reasonChip}>{reason}</Text>
        </View>
        {note ? <Text style={[type.body, { color: ui.body }]}>{note}</Text> : null}
      </View>
    </View>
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
            <Icon size={ICON.md} color={approved ? ui.ok : ui.body} strokeWidth={ICON.stroke} />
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

  const deciding: Deciding = {
    requestId: request.id,
    ticketId: ticket.id,
    plate: ticket.vehiclePlate,
    requesterName: request.requester.name,
    reason: request.reason.name,
    note: request.note,
    createdAt: request.createdAt,
    detail: ticket,
  };
  // D3 X2: a one line banner; the decision happens in the same sheet as To check's
  return (
    <>
      <Pressable
        onPress={() => sheet.current?.open()}
        style={({ pressed }) => [styles.banner, pressed && { backgroundColor: ui.softPress }]}
        accessibilityRole="button"
        accessibilityLabel={`Transfer asked by ${request.requester.name}, ${request.reason.name}. Decide`}
      >
        <View style={styles.lead}>
          <ArrowLeftRight size={ICON.md} color={ui.soonFg} strokeWidth={ICON.stroke} />
        </View>
        <Text style={[type.body, { flex: 1, minWidth: 0 }]}>
          <Text style={{ fontWeight: '700' }}>{firstName(request.requester.name)} asks to hand over</Text>
          <Text style={{ color: ui.muted }}> · {request.reason.name}</Text>
        </Text>
        <ChevronRight size={ICON.md} color={ui.faint} strokeWidth={ICON.stroke} />
      </Pressable>
      <DecideSheet
        sheetRef={sheet}
        deciding={deciding}
        offline={offline}
        onDecline={() => {
          sheet.current?.close();
          onDecline(request);
        }}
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
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: ui.ink },
  asker: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, borderRadius: 14, backgroundColor: ui.softPress },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 11, fontWeight: '700', color: ui.navy },
  reasonChip: { fontSize: 12, fontWeight: '600', color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  sheetTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  jobLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  openLink: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: TOUCH, paddingLeft: 10 },
  openText: { fontSize: 14, fontWeight: '600', color: ui.navy },
  label: { fontSize: 13, fontWeight: '600', color: ui.muted, textTransform: 'uppercase', letterSpacing: 0.3, marginTop: 6 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH + 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: ui.card, borderWidth: 1, borderColor: ui.tabLine },
  lead: { width: 34, height: 34, borderRadius: 17, backgroundColor: ui.soonBg, alignItems: 'center', justifyContent: 'center' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center' },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: ui.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: ui.navy },
  pickName: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pick: { minHeight: TOUCH + 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, borderColor: ui.tabLine },
  pickOn: { backgroundColor: ui.soft, borderColor: ui.navy },
  suggested: { fontSize: 12, fontWeight: '600', color: ui.navy, backgroundColor: ui.navyTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', flexShrink: 1 },
});
