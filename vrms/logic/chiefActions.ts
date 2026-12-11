import type { TicketDetail, VrmsPermissions } from '../types';
import type { RosterRow } from './decisions';
import { firstName } from './format';
import { fromLabel, garageFirst, type TicketGarage } from './garagePick';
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
    // Spec 0049, AC-12: a held ticket's date follows the hold (Change date), never a hand edit
    // QA: the ticket's own answer (garage scoped, as the web), the key only on an older cached copy
    moveDue: (ticket.can?.editDueDate ?? hasKey(permissions, 'ticket.due_date.edit')) && !DONE.includes(ticket.status) && ticket.status !== 'ON_HOLD',
  };
}

/**
 * F7 (owner, Dec 2026): on a ticket sent for checking or at an outside shop, the backend also takes
 * a team change (0019 AC-9). The phone lets the chief add people there, never take anyone off;
 * a closed or cancelled ticket stays off (it needs an unlock and a reason, a web job).
 */
const ADD_ONLY = ['FOR_VERIFICATION', 'OUTSOURCED', 'PENDING_APPROVAL'];

export function canAddMechanics(ticket: Pick<TicketDetail, 'status' | 'can'>, permissions: VrmsPermissions | null): boolean {
  return (ticket.can?.assign ?? hasKey(permissions, 'ticket.assign')) && ADD_ONLY.includes(ticket.status);
}

/** Add only: a tap on someone on the job does nothing; anyone else toggles. */
export function toggleAddOnly(picked: ReadonlySet<string>, current: readonly string[], id: string): ReadonlySet<string> {
  if (current.includes(id)) return picked;
  const next = new Set(picked);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** The bottom bar's late actions: only on a late ticket, only what the chief may do. */
export function lateBarActions(ticket: Pick<TicketDetail, 'status' | 'can' | 'dueAt' | 'dueSoonAt'>, permissions: VrmsPermissions | null, now: Date = new Date()): ChiefActions | null {
  if (!lateText(ticket, now)) return null;
  const actions = chiefActions(ticket, permissions);
  return actions.reassign || actions.moveDue ? actions : null;
}

/**
 * Who can be on the ticket: active people who take repairs, plus anyone on it now who lost that
 * (the server lets them stay, never be added). Those on it first, then free, then the lightest load.
 */
export function teamChoices(roster: RosterRow[], onIt: ReadonlySet<string>, ticketGarage?: TicketGarage | null): RosterRow[] {
  const ordered = roster
    .filter((row) => row.isActive && (row.assignable || onIt.has(row.mechanicId)))
    .sort((a, b) => {
      const on = Number(onIt.has(b.mechanicId)) - Number(onIt.has(a.mechanicId));
      if (on !== 0) return on;
      if (a.occupied !== b.occupied) return a.occupied ? 1 : -1;
      return a.total - b.total || a.name.localeCompare(b.name);
    });
  if (!ticketGarage) return ordered;
  // Spec 0046, AC-15: the ticket's garage first, then the others, but below the people on the
  // job, so someone on it from another garage never sinks under every local mechanic
  const on = ordered.filter((row) => onIt.has(row.mechanicId));
  return [...on, ...garageFirst(ordered.filter((row) => !onIt.has(row.mechanicId)), ticketGarage)];
}

/**
 * The tag on a "Who's on this job" row, following the tick so a change reads before Save:
 * "On it now", "Coming off" (unticked), "Adding" (newly ticked), or where an unticked helper is from.
 */
export function teamBadge(row: Pick<RosterRow, 'mechanicId' | 'garage'>, onIt: ReadonlySet<string>, picked: ReadonlySet<string>, ticketGarage?: TicketGarage | null): string | null {
  const from = fromLabel(row.garage, ticketGarage);
  if (onIt.has(row.mechanicId)) return picked.has(row.mechanicId) ? 'On it now' : 'Coming off';
  if (picked.has(row.mechanicId)) return from ? `Adding, ${from}` : 'Adding';
  return from;
}

/** The ticket's whole mechanic list: those kept in their order, then those added. */
export function teamBody(current: string[], picked: ReadonlySet<string>, updatedAt: string) {
  const kept = current.filter((id) => picked.has(id));
  const added = [...picked].filter((id) => !current.includes(id));
  return { mechanics: [...kept, ...added].map((id) => ({ id })), lastUpdatedAt: updatedAt };
}

export type TeamChange = { added: string[]; removed: string[] };

export function teamChange(current: { id: string; name: string }[], picked: ReadonlySet<string>, names: ReadonlyMap<string, string>): TeamChange {
  return {
    added: [...picked].filter((id) => !current.some((one) => one.id === id)).map((id) => names.get(id) ?? 'someone'),
    removed: current.filter((one) => !picked.has(one.id)).map((one) => one.name),
  };
}

function list(names: string[]): string {
  const short = names.map((name) => firstName(name));
  return short.length <= 2 ? short.join(' and ') : `${short.length} people`;
}

/** Save's label: "Add Ana", "Remove Pedro", "Replace Pedro with Ana", "Add 2, remove 1"; null when nothing changed. */
export function teamSaveLabel(change: TeamChange): string | null {
  const { added, removed } = change;
  if (added.length === 0 && removed.length === 0) return null;
  if (removed.length === 0) return `Add ${list(added)}`;
  if (added.length === 0) return `Remove ${list(removed)}`;
  if (added.length === 1 && removed.length === 1) return `Replace ${firstName(removed[0]!)} with ${firstName(added[0]!)}`;
  return `Add ${added.length}, remove ${removed.length}`;
}

/** The toast after a save: "Ana is on KAB 123 now", "KAB 123's team changed". */
export function teamSavedText(plate: string, change: TeamChange): string {
  if (change.added.length === 1 && change.removed.length <= 1) return `${firstName(change.added[0]!)} is on ${plate} now`;
  return `${plate}’s team changed`;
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

/** A month as weeks of day numbers, Sunday first; null pads the first and last week (R10 calendar). */
export function calendarWeeks(year: number, month: number): (number | null)[][] {
  const first = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array<null>(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** Whole days from today to a calendar day (negative before today). */
export function dayOffset(year: number, month: number, day: number, now: Date = new Date()): number {
  return Math.round((Date.UTC(year, month, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

/** A day the calendar lets the chief pick: today up to the server's 90 days. */
export function dayPickable(offset: number): boolean {
  return offset >= 0 && offset <= MAX_DUE_DAYS;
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
/** Hours as the web's preview says them ("36 h"). */
export function dueHoursText(hours: number): string {
  return `${Math.round(hours * 100) / 100} h`;
}

/** Spec 0030, AC-9: where the automatic date comes from, as the web's preview says it. */
export function automaticDueLine(preview: { source: 'PRIORITY' | 'ISSUE_TYPE'; priorityHours: number; issueHours: number; escalated: boolean }): string {
  if (preview.escalated) return `Its usual time has passed, so it is due ${dueHoursText(preview.priorityHours)} from now.`;
  return preview.source === 'ISSUE_TYPE' ? `From its issues: ${dueHoursText(preview.issueHours)} of work.` : `From its priority: ${dueHoursText(preview.priorityHours)}.`;
}

export const DUE_REASONS = ['Waiting for parts', 'More work found', 'Mechanic out today', 'Shop is backed up'] as const;

export function dueBody(at: Date, reason: string, updatedAt: string) {
  return { dueAt: isoWithOffset(at), reason: reason.trim(), lastUpdatedAt: updatedAt };
}
