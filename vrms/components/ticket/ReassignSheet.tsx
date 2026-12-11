import { useState } from 'react';
import { Text } from 'react-native';

import { failureParts, fetchRoster, reassignTicket } from '../../api/decisions';
import { searchByName } from '../../logic/forms';
import { teamBadge, teamBody, teamChange, teamChoices, teamSaveLabel, teamSavedText, toggleAddOnly } from '../../logic/chiefActions';
import { decisionFailure, type RosterRow } from '../../logic/decisions';
import { saveDetail } from '../../repositories/ticketCache';
import type { TicketView } from '../../types';
import { haptic, showDecisionFailure, showNeedsConnection, showToast } from '../../ui/feedback';
import { Button, SkeletonRows } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { type } from '../../ui/tokens';
import { MechanicSearch } from '../MechanicSearch';
import { MechanicPicks } from '../TransferDecision';

// VRMS spec 0035 child 0002: the chief's "Who's on this job" (Reassign). The people on it now
// start ticked; untick to take someone off, tick to add a helper. Save names the change and sends
// the whole list (PUT /vrms/repairs/:id/assignments). Online only, never queued.

export function ReassignSheet({
  sheetRef,
  ticket,
  userId,
  offline,
  onDone,
  addOnly = false,
}: {
  sheetRef: React.RefObject<SheetHandle | null>;
  ticket: Pick<TicketView, 'id' | 'vehiclePlate' | 'updatedAt' | 'mechanics'> & Partial<Pick<TicketView, 'garage' | 'garageLocation'>>;
  userId: string;
  offline: boolean;
  onDone: () => void;
  /** F7: add people only (a ticket being checked or at a shop); those on it stay ticked. */
  addOnly?: boolean;
}) {
  const current = ticket.mechanics.map((one) => one.id);
  const [roster, setRoster] = useState<RosterRow[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(current));
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const onIt = new Set(current);
  const ticketGarage = { id: ticket.garage?.id, name: ticket.garage?.name ?? ticket.garageLocation };
  const choices = roster ? teamChoices(roster, onIt, ticketGarage) : [];
  // A tick stays on screen whatever is typed, so a search never hides who is on the job
  const shown = searchByName(choices, query, (row) => picked.has(row.mechanicId));
  const names = new Map(choices.map((row) => [row.mechanicId, row.name]));
  const change = teamChange(ticket.mechanics, picked, names);
  const label = teamSaveLabel(change);

  const toggle = (id: string) =>
    setPicked((now) => {
      if (addOnly) return toggleAddOnly(now, current, id);
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const send = async () => {
    if (!label || picked.size === 0) return;
    if (offline) return showNeedsConnection();
    setBusy(true);
    try {
      const detail = await reassignTicket(ticket.id, teamBody(current, picked, ticket.updatedAt));
      await saveDetail(userId, detail).catch(() => undefined);
      haptic.success();
      showToast(teamSavedText(ticket.vehiclePlate, change));
      sheetRef.current?.close();
      onDone();
    } catch (error) {
      const parts = failureParts(error);
      const outcome = decisionFailure(parts.status, parts.code, parts.message);
      haptic.warning();
      showDecisionFailure(outcome);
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
      title={addOnly ? `Add to ${ticket.vehiclePlate}` : `Who’s on ${ticket.vehiclePlate}`}
      onOpened={() => {
        setPicked(new Set(ticket.mechanics.map((one) => one.id)));
        setQuery('');
        void fetchRoster()
          .then(setRoster)
          .catch(() => setRoster([]));
      }}
    >
      <Text style={type.cap}>
        {addOnly ? 'Tick someone to add them. The people on it stay on. Everyone added gets a note.' : 'Tick a helper to add them, untick someone to take them off. Everyone changed gets a note.'}
      </Text>
      {!roster ? <SkeletonRows count={3} /> : null}
      {roster && choices.length === 0 ? <Text style={type.body}>No one can take repairs right now.</Text> : null}
      {roster && choices.length > 1 ? <MechanicSearch query={query} onQuery={setQuery} /> : null}
      {query && shown.length === 0 ? <Text style={type.cap}>No one matches “{query.trim()}”</Text> : null}
      <MechanicPicks multi rows={shown} chosen={picked} onPick={toggle} badge={(row) => teamBadge(row, onIt, picked, ticketGarage)} />
      {roster && picked.size === 0 ? <Text style={type.cap}>Keep at least one person on the job.</Text> : null}
      <Button label={picked.size === 0 ? 'Pick someone' : (label ?? 'No changes')} tone="navy" disabled={busy || offline || !label || picked.size === 0} onPress={() => void send()} />
    </Sheet>
  );
}
