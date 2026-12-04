import type { RepairStatus, TicketDetail, TicketMove } from '../types';

// VRMS spec 0035, AC-7: the bottom bar shows the server's `moves[]`; nothing is decided from a
// role here. The mechanic's two moves (Start work, Send) and the chief's Return and Verify and
// close (child 0002, AC-26); the Admin's other moves stay on the web.
const PHONE_MOVES: readonly string[] = ['IN_PROGRESS', 'FOR_VERIFICATION', 'CLOSED'];

export function phoneMoves(ticket: Pick<TicketDetail, 'moves'> | null | undefined): TicketMove[] {
  return (ticket?.moves ?? []).filter((move) => PHONE_MOVES.includes(move.to));
}

/** History and closed tickets open read only (AC-14): no bottom bar. */
export function isReadOnlyStatus(status: string): boolean {
  return status === 'CLOSED' || status === 'CANCELLED';
}

/** The body of a move with nothing to ask (Start work, AC-8). */
export function simpleMoveBody(to: RepairStatus | string, updatedAt: string) {
  return { status: to, lastUpdatedAt: updatedAt };
}

export const STALE_MESSAGE = 'This ticket changed. Check it and try again.';

const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  FOR_VERIFICATION: 'For verification',
  OUTSOURCED: 'Outsourced',
  PENDING_APPROVAL: 'Pending approval',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

/** Build 5, F-5: what a move from the ticket's bar says once the server took it. */
export function moveDoneText(from: string, to: string): { title: string; sub?: string } {
  if (to === 'IN_PROGRESS') return from === 'ON_HOLD' ? { title: 'Job resumed' } : { title: 'Work started', sub: 'Steps are open' };
  if (to === 'ON_HOLD') return { title: 'Put on hold' };
  if (to === 'FOR_VERIFICATION') return { title: 'Sent to the chief', sub: 'The chief gets a push' };
  return { title: `Now ${statusLabel(to)}` };
}

/** VRMS design.md, ticket status colors: five groups; an unknown value looks Stopped. */
export type StatusGroup = 'waiting' | 'working' | 'signOff' | 'finished' | 'stopped';

export function statusGroup(status: string): StatusGroup {
  switch (status) {
    case 'OPEN':
    case 'ASSIGNED':
    case 'ON_HOLD':
    case 'PENDING_APPROVAL':
      return 'waiting';
    case 'IN_PROGRESS':
    case 'OUTSOURCED':
      return 'working';
    case 'FOR_VERIFICATION':
      return 'signOff';
    case 'CLOSED':
      return 'finished';
    default:
      return 'stopped';
  }
}

export function priorityLabel(priority: string): string {
  return priority ? priority.charAt(0) + priority.slice(1).toLowerCase() : '';
}
