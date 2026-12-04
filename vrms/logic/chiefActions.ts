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

/** "Now: Juan D., Ana C." for the picker's header; null when no one has it. */
export function nowOnIt(mechanics: { name: string }[]): string | null {
  if (mechanics.length === 0) return null;
  const short = (name: string) => {
    const [first, ...rest] = name.trim().split(/\s+/);
    const last = rest.at(-1);
    return last ? `${first} ${last[0]}.` : (first ?? name);
  };
  return `Now: ${mechanics.map((one) => short(one.name)).join(', ')}`;
}

/** The toast after a reassign. */
export function reassignedText(plate: string, name: string): string {
  return `${plate} handed to ${name}`;
}

// ---- Move due date

/** A due date as the form holds it: days from today and minutes after midnight. */
export type DuePick = { offset: number; minutes: number };
export const TIME_STEP = 30;
const END_OF_DAY = 17 * 60;

/** The phone's local moment for a pick. */
export function dueAtOf(pick: DuePick, now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + pick.offset, 0, pick.minutes, 0, 0);
}

/** The quick picks still ahead: Today 17:00 (gone after five), Tomorrow, In 2 days, In a week. */
export function quickDuePicks(now: Date = new Date()): { id: string; name: string; pick: DuePick }[] {
  return [
    { id: 'today', name: 'Today, 17:00', pick: { offset: 0, minutes: END_OF_DAY } },
    { id: 'tomorrow', name: 'Tomorrow, 17:00', pick: { offset: 1, minutes: END_OF_DAY } },
    { id: 'two', name: 'In 2 days', pick: { offset: 2, minutes: END_OF_DAY } },
    { id: 'week', name: 'In a week', pick: { offset: 7, minutes: END_OF_DAY } },
  ].filter((one) => dueAtOf(one.pick, now).getTime() > now.getTime());
}

/** The first pick: tomorrow at 17:00, a common promise when a job runs over. */
export const DEFAULT_DUE: DuePick = { offset: 1, minutes: END_OF_DAY };

/** The day stepper: today to the server's 90 days. */
export function stepDay(pick: DuePick, direction: 1 | -1): DuePick {
  return { ...pick, offset: Math.min(Math.max(pick.offset + direction, 0), MAX_DUE_DAYS) };
}

/** The time stepper: half hours, within the day. */
export function stepTime(pick: DuePick, direction: 1 | -1): DuePick {
  return { ...pick, minutes: Math.min(Math.max(pick.minutes + direction * TIME_STEP, 0), 24 * 60 - TIME_STEP) };
}

/** The day stepper's text: "Today", "Tomorrow", else "Mon 8 Dec". */
export function dayText(offset: number, now: Date = new Date()): string {
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "17:00". */
export function timeText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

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
