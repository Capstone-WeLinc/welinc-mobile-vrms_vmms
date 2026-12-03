import { useCallback, useEffect, useState } from 'react';

import { onTicketsChanged } from '../events';
import { lateText, stepProgress, workingOnTicket } from '../logic/myTickets';
import { readList, readMeta, writeMeta } from '../repositories/ticketCache';
import { onOutboxChange } from '../sync/engine';
import { applyWaiting } from '../sync/overlay';
import { waitingRowsFor } from '../repositories/outbox';
import type { TicketView } from '../types';

// VRMS spec 0035 child 0002, AC-10: the working on bar's facts, read from the cache with this
// phone's waiting ticks drawn on top, so a tick shows on the ring at once.

export type WorkingOn = {
  ticketId: string;
  plate: string;
  late: string | null;
  ticked: number;
  total: number;
  next: string | null;
};

type LastWorked = { ticketId: string; at: string };

/** Call when the person opens or ticks a ticket on this phone. */
export async function markLastWorked(ticketId: string): Promise<void> {
  await writeMeta('vrms_last_worked_ticket', { ticketId, at: new Date().toISOString() } satisfies LastWorked);
}

export function useWorkingOn(userId: string | null): WorkingOn | null {
  const [state, setState] = useState<WorkingOn | null>(null);

  const read = useCallback(async () => {
    if (!userId) {
      setState(null);
      return;
    }
    const [mine, last] = await Promise.all([readList(userId, 'mine'), readMeta<LastWorked>('vrms_last_worked_ticket')]);
    const ticket = workingOnTicket(mine, last?.ticketId ?? null);
    if (!ticket) {
      setState(null);
      return;
    }
    const shown = applyWaiting(ticket, await waitingRowsFor(userId, ticket.id)) as TicketView;
    const progress = stepProgress(shown);
    setState({ ticketId: ticket.id, plate: ticket.vehiclePlate, late: lateText(ticket), ...progress });
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cache read and the server answer arrive later
    void read().catch(() => undefined);
    const stopTickets = onTicketsChanged(() => void read().catch(() => undefined));
    const stopOutbox = onOutboxChange(() => void read().catch(() => undefined));
    return () => {
      stopTickets();
      stopOutbox();
    };
  }, [read]);

  return state;
}
