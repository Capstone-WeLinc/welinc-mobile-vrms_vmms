import { issueText } from './issueText';
import type { VrmsTodayChief, VrmsTodayItem } from '../../services/todayList';
import type { TicketDetail, TicketView } from '../types';
import { duePill } from './myTickets';

// VRMS spec 0035 child 0002, AC-35 (D3): the Repairs part of the Dashboard's Today, from the
// Repairs cache. Late and due today follow the My tickets pills' day rule; In progress and On hold
// show as in progress. A sent back ticket keeps its own date and gets its label.

const OPEN = new Set(['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD']);

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The sent back ids: the server's when it answered, else In progress tickets whose cached detail has a send back. */
export function sentBackIdsFrom(server: ReadonlySet<string> | null, mine: TicketView[], details: ReadonlyMap<string, TicketDetail>): ReadonlySet<string> {
  if (server) return server;
  return new Set(mine.filter((ticket) => ticket.status === 'IN_PROGRESS' && details.get(ticket.id)?.lastRejection).map((ticket) => ticket.id));
}

export function todayItems(mine: TicketView[], sentBack: ReadonlySet<string>, now: Date = new Date()): VrmsTodayItem[] {
  const items: VrmsTodayItem[] = [];
  for (const ticket of mine) {
    if (!OPEN.has(ticket.status)) continue;
    const pill = duePill(ticket, now);
    const due = ticket.dueAt ? new Date(ticket.dueAt) : null;
    const state: VrmsTodayItem['state'] | null =
      pill?.tone === 'late' ? 'late' : due && !Number.isNaN(due.getTime()) && sameLocalDay(due, now) ? 'dueToday' : ticket.status === 'ASSIGNED' ? null : 'inProgress';
    if (!state) continue;
    items.push({ ticketId: ticket.id, plate: ticket.vehiclePlate, issue: issueText(ticket.issueDescription), state, sentBack: sentBack.has(ticket.id), dueAt: ticket.dueAt ?? null });
  }
  return items;
}

/** The chief's one row: null without To check, or when nothing waits. */
export function chiefSummary(showsToCheck: boolean, toCheck: number, transfers: number): VrmsTodayChief {
  if (!showsToCheck || toCheck + transfers === 0) return null;
  return { toCheck, transfers };
}
