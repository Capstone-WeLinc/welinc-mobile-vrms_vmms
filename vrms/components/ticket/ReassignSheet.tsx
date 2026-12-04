import { useState } from 'react';
import { Text } from 'react-native';

import { failureParts, fetchRoster, reassignTicket } from '../../api/decisions';
import { nowOnIt, reassignBody, reassignChoices, reassignedText } from '../../logic/chiefActions';
import { decisionFailure, type RosterRow } from '../../logic/decisions';
import { saveDetail } from '../../repositories/ticketCache';
import type { TicketDetail } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, SkeletonRows } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { type } from '../../ui/tokens';
import { MechanicPicks } from '../TransferDecision';

// VRMS spec 0035 child 0002: the chief's Reassign on a late ticket, the same picker as a transfer.
// The one person picked replaces everyone on the ticket. Online only, never queued.

export function ReassignSheet({
  sheetRef,
  ticket,
  userId,
  offline,
  onDone,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  ticket: TicketDetail;
  userId: string;
  offline: boolean;
  onDone: () => void;
}) {
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const choices = roster ? reassignChoices(roster) : [];
  const onIt = new Set(ticket.mechanics.map((one) => one.id));
  const pickedName = choices.find((row) => row.mechanicId === picked)?.name ?? null;
  // Picking only the one already on it alone changes nothing
  const same = picked !== null && onIt.size === 1 && onIt.has(picked);
  const now = nowOnIt(ticket.mechanics);

  const send = async () => {
    if (!picked || !pickedName) return;
    if (offline) return showToast('Decisions need a connection');
    setBusy(true);
    try {
      const detail = await reassignTicket(ticket.id, reassignBody(picked, ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(reassignedText(ticket.vehiclePlate, pickedName));
      sheetRef.current?.close();
      onDone();
    } catch (error) {
      const parts = failureParts(error);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      showToast(outcome.message);
      if (outcome.kind === 'refresh') {
        sheetRef.current?.close();
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      ref={sheetRef}
      snap="85%"
      title={`Reassign ${ticket.vehiclePlate} to`}
      onOpened={() => {
        setPicked(null);
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
    >
      {now ? <Text style={[type.body, { fontWeight: '600' }]}>{now}</Text> : null}
      <Text style={type.cap}>The one you pick takes the whole job{now ? ' and the others come off it' : ''}. They get a note.</Text>
      {!roster ? <SkeletonRows count={3} /> : null}
      {roster && choices.length === 0 ? <Text style={type.body}>No one can take repairs right now.</Text> : null}
      <MechanicPicks rows={choices} chosen={picked} onPick={(id) => setPicked(picked === id ? null : id)} badge={(row) => (onIt.has(row.mechanicId) ? 'On it now' : null)} />
      <Button label={pickedName && !same ? `Reassign to ${pickedName}` : 'Reassign'} tone="navy" disabled={busy || offline || !picked || same} onPress={() => void send()} />
    </Sheet>
  );
}
