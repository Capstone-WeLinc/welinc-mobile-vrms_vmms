import type { TimelineEvent } from '../api/ticketReads';
import { statusLabel } from './moves';

// VRMS spec 0035 child 0002, AC-16: This repair, the ticket's timeline in the phone's words.
// Cost events never reach a mechanic (the server leaves them out without the cost right).

const LABELS: Record<string, string> = {
  CREATED: 'Ticket opened',
  MECHANIC_ASSIGNED: 'Mechanic assigned',
  MECHANIC_UNASSIGNED: 'Mechanic taken off',
  ATTACHMENT_ADDED: 'Photo added',
  ATTACHMENT_REMOVED: 'Photo removed',
  ATTACHMENT_MOVED: 'Photo moved',
  TICKET_EDITED: 'Details edited',
  ISSUE_ADDED: 'Issue added',
  ISSUE_EDITED: 'Issue edited',
  ISSUE_REMOVED: 'Issue removed',
  STEP_CHECKED: 'Step ticked',
  STEP_UNCHECKED: 'Step unticked',
  STEP_ADDED: 'Step added',
  STEP_REMOVED: 'Step removed',
  STEP_EDITED: 'Step reworded',
  STEP_MOVED: 'Step moved',
  KNOWLEDGE_LINK: 'Known fix linked',
  GARAGE_CHANGE: 'Garage changed',
  LOCKED: 'Locked',
  UNLOCK: 'Unlocked',
  EXPEDITE_REQUESTED: 'Asked to hurry',
  TRANSFER_REQUESTED: 'Transfer asked',
  TRANSFER_APPROVED: 'Transfer approved',
  TRANSFER_DECLINED: 'Transfer turned down',
  TRANSFER_CANCELLED: 'Transfer withdrawn',
  OUTSOURCE_SENT: 'Sent to an outside shop',
  OUTSOURCE_BROUGHT_BACK: 'Brought back in house',
  STATUS_OVERRIDE: 'Status set by the Admin',
  TIME_AUTO_STOPPED: 'Clock stopped automatically',
  TIME_STOPPED: 'Clock stopped',
  TIME_CORRECTED: 'Time corrected',
  TIME_ADDED: 'Time added',
  TIME_REMOVED: 'Time removed',
};

/** "Sent for verification", "Sent back", "Work started", "Closed", else the event's label. */
export function eventTitle(event: Pick<TimelineEvent, 'type' | 'changes'>): string {
  if (event.type === 'STATUS_CHANGE') {
    const change = event.changes.find((c) => c.field === 'repairStatus' || c.field === 'status');
    const before = change?.before ?? null;
    const after = change?.after ?? null;
    if (after === 'IN_PROGRESS' && before === 'FOR_VERIFICATION') return 'Sent back';
    if (after === 'IN_PROGRESS' && before === 'ASSIGNED') return 'Work started';
    if (after === 'FOR_VERIFICATION') return 'Sent for verification';
    if (after === 'CLOSED') return 'Verified and closed';
    return after ? `Now ${statusLabel(after)}` : 'Status changed';
  }
  return LABELS[event.type] ?? 'Updated';
}

/** The timeline a mechanic reads: ticks are folded away (the steps show them). */
export function phoneTimeline(events: TimelineEvent[]): TimelineEvent[] {
  return events.filter((event) => event.type !== 'STEP_CHECKED' && event.type !== 'STEP_UNCHECKED' && event.type !== 'COST_UPDATE');
}
