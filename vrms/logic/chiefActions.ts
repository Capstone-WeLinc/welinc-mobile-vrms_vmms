import type { TicketDetail, VrmsPermissions } from '../types';
import type { RosterRow } from './decisions';
import { lateText } from './myTickets';
import { hasKey } from './permissions';

// VRMS spec 0035 child 0002: the chief's two answers to a late ticket, Reassign and Move due date
// (welinc-backend-vrms PUT /vrms/repairs/:id/assignments with ticket.assign, PUT
// /vrms/repairs/:id/due-date with ticket.due_date.edit). Online only, like the chief's other
// decisions. The server checks the keys again and answers 409 on a stale or closed ticket.

/** Statuses where the people on a ticket still matter: a shop or a closed ticket keeps its own. */
const REASSIGNABLE = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'ON_HOLD'];
const DONE = ['CLOSED', 'CANCELLED'];
/** The server's limit on a date set by hand (spec 0030, AC-8). */
export const MAX_DUE_DAYS = 90;

export type ChiefActions = { reassign: boolean; moveDue: boolean };

/** What the chief may do on this ticket from the "…" menu, late or not. */
export function chiefActions(ticket: Pick<TicketDetail, 'status' | 'can'>, permissions: VrmsPermissions | null): ChiefActions {
  const assign = ticket.can?.assign ?? hasKey(permissions, 'ticket.assign');
  return {
    reassign: assign && REASSIGNABLE.includes(ticket.status),
    moveDue: hasKey(permissions, 'ticket.due_date.edit') && !DONE.includes(ticket.status),
  };
}

/** The bottom bar's late actions: only on a late ticket, only what the chief may do. */
export function lateBarActions(ticket: Pick<TicketDetail, 'status' | 'can' | 'dueAt' | 'dueSoonAt'>, permissions: VrmsPermissions | null, now: Date = new Date()): ChiefActions | null {
  if (!lateText(ticket, now)) return null;
  const actions = chiefActions(ticket, permissions);
  return actions.reassign || actions.moveDue ? actions : null;
}

/** Who can take the ticket: active, assignable people, free first, then the lightest load. */
export function reassignChoices(roster: RosterRow[]): RosterRow[] {
  return roster
    .filter((row) => row.isActive && row.assignable)
    .sort((a, b) => (a.occupied !== b.occupied ? (a.occupied ? 1 : -1) : a.total - b.total || a.name.localeCompare(b.name)));
}

/** Reassign replaces everyone on the ticket with the one person picked. */
export function reassignBody(mechanicId: string, updatedAt: string) {
  return { mechanics: [{ id: mechanicId }], lastUpdatedAt: updatedAt };
}

/** The toast after a reassign. */
export function reassignedText(plate: string, name: string): string {
  return `${plate} handed to ${name}`;
}

// ---- Move due date

export type DueDay = { id: string; name: string; offset: number };
export const DUE_TIMES = ['08:00', '10:00', '12:00', '15:00', '17:00'] as const;
export type DueTime = (typeof DUE_TIMES)[number];

/** Today, Tomorrow, the next five days by name ("Mon 8"), and a week out. */
export function dueDays(now: Date = new Date()): DueDay[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((offset) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const name =
      offset === 0
        ? 'Today'
        : offset === 1
          ? 'Tomorrow'
          : offset === 7
            ? 'In a week'
            : `${day.toLocaleDateString('en-GB', { weekday: 'short' })} ${day.getDate()}`;
    return { id: String(offset), name, offset };
  });
}

/** The phone's local moment for a day offset and a time. */
export function dueAtFrom(offset: number, time: DueTime, now: Date = new Date()): Date {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hours, minutes, 0, 0);
}

/** The times still ahead on that day (all of them after today). */
export function openTimes(offset: number, now: Date = new Date()): DueTime[] {
  return DUE_TIMES.filter((time) => dueAtFrom(offset, time, now).getTime() > now.getTime());
}

/** The first pick: tomorrow at 17:00, a common promise when a job runs over. */
export const DEFAULT_DUE = { offset: 1, time: '17:00' as DueTime };

/** "2026-12-05T17:00:00+08:00": the server wants the phone's offset, never a guess. */
export function isoWithOffset(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day}T${time}${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

/** Null when the server would take it: after now and at most 90 days out. */
export function dueDateError(at: Date, now: Date = new Date()): string | null {
  if (at.getTime() <= now.getTime()) return 'Pick a time after now';
  if (at.getTime() > now.getTime() + MAX_DUE_DAYS * 86_400_000) return `Pick a date at most ${MAX_DUE_DAYS} days away`;
  return null;
}

/** "Mon 8 Dec, 17:00". */
export function dueText(at: Date): string {
  const day = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${time}`;
}

/** Reasons a chief gives most; a tap fills the box, which they can still change. */
export const DUE_REASONS = ['Waiting for parts', 'More work found', 'Mechanic out today', 'Shop is backed up'] as const;

export function dueBody(at: Date, reason: string, updatedAt: string) {
  return { dueAt: isoWithOffset(at), reason: reason.trim(), lastUpdatedAt: updatedAt };
}
