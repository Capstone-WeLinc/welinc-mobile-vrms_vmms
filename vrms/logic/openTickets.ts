import type { VrmsPermissions } from '../types';
import { chiefActions, type ChiefActions } from './chiefActions';
import { byDue, lateText } from './myTickets';
import { hasKey } from './permissions';
import type { TeamTicket } from './team';

// The chief's All open list (the web's `view=open` preset): every open ticket the chief can read,
// late first, with the two answers the backend allows from it, Reassign and Move due date.

export type OpenFilter = 'all' | 'late';

/** `GET /vrms/repairs?view=open` answers 403 without `ticket.view_all`, as the web's sidebar. */
export function showsOpenList(permissions: VrmsPermissions | null): boolean {
  return hasKey(permissions, 'ticket.view_all');
}

/** Plate or repair number, spaces ignored ("kab123" finds "KAB 123"). */
export function matchesPlate(ticket: Pick<TeamTicket, 'vehiclePlate' | 'repairNumber'>, term: string): boolean {
  const squash = (text: string | undefined) => (text ?? '').toLowerCase().replace(/[\s-]+/g, '');
  const needle = squash(term);
  if (!needle) return true;
  return squash(ticket.vehiclePlate).includes(needle) || squash(ticket.repairNumber).includes(needle);
}

/** The rows shown: the filter and the typed plate, Critical first, then the earliest due. */
export function openRows<T extends TeamTicket>(tickets: T[], filter: OpenFilter, term: string, now: Date = new Date()): T[] {
  return tickets
    .filter((ticket) => (filter === 'late' ? lateText(ticket, now) !== null : true))
    .filter((ticket) => matchesPlate(ticket, term))
    .sort(byDue);
}

export function lateCount(tickets: TeamTicket[], now: Date = new Date()): number {
  return tickets.filter((ticket) => lateText(ticket, now) !== null).length;
}

/** What a row's "…" offers: the ticket's own `can` when the list sent it, else the keys. */
export function openRowActions(ticket: Pick<TeamTicket, 'status' | 'can'>, permissions: VrmsPermissions | null): ChiefActions {
  return chiefActions({ status: ticket.status, can: ticket.can }, permissions);
}

/** The empty line for each filter, searched or not. */
export function openEmptyText(filter: OpenFilter, term: string): { title: string; body: string } {
  if (term.trim()) return { title: 'No matches', body: 'Try the plate or the repair number.' };
  return filter === 'late'
    ? { title: 'Nothing late', body: 'Tickets past their due date show here.' }
    : { title: 'No open repair tickets', body: 'New tickets show up here.' };
}

// ---- Plate search: a chief's search also asks the server for anyone's open ticket

/** The open read's search: the same route and preset as the list, first 20 hits. */
export function openSearchParams(term: string, garageId: string | null = null) {
  return { view: 'open', search: term.trim(), page: 1, limit: 20, ...(garageId ? { garageId } : {}) };
}

/** The server's open hits not already shown under the chief's own groups. */
export function otherOpenHits<T extends { id: string; status: string }>(shown: { id: string }[], hits: T[]): T[] {
  const ids = new Set(shown.map((ticket) => ticket.id));
  return hits.filter((hit) => !ids.has(hit.id) && hit.status !== 'CLOSED' && hit.status !== 'CANCELLED');
}
