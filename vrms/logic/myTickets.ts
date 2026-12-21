import { issueText } from './issueText';
import type { HoldShort, TicketDetail, TicketView } from '../types';
import { formatClock, formatDay, formatWeekday } from './format';

// VRMS spec 0035 child 0002, K6: the pure rules behind My tickets (AC-7 to AC-10, AC-12), kept
// apart from React so they are unit tested.

const DAY_MS = 86_400_000;

export const byDue = (a: Pick<TicketView, 'priority' | 'dueAt'>, b: Pick<TicketView, 'priority' | 'dueAt'>) => {
  // Build 5, F-1: a Critical truck (off the road) comes first, whatever its due date
  const critical = Number(b.priority === 'CRITICAL') - Number(a.priority === 'CRITICAL');
  if (critical !== 0) return critical;
  if (a.dueAt === b.dueAt) return 0;
  if (!a.dueAt) return 1;
  if (!b.dueAt) return -1;
  return a.dueAt.localeCompare(b.dueAt);
};

export type ToDoSections = { sentBack: TicketView[]; inProgress: TicketView[]; toStart: TicketView[] };

/**
 * AC-7: Sent back to you (the `view=sentBack` ids), In progress (In progress and On hold), To
 * start (Assigned), each Critical first, then by the earliest due date. Outsourced and Pending approval never reach a
 * mechanic, and For verification sits in Waiting, so they are left out.
 */
export function toDoSections(mine: TicketView[], sentBackIds: ReadonlySet<string>): ToDoSections {
  const sections: ToDoSections = { sentBack: [], inProgress: [], toStart: [] };
  for (const ticket of mine) {
    if (ticket.status === 'IN_PROGRESS' && sentBackIds.has(ticket.id)) sections.sentBack.push(ticket);
    else if (ticket.status === 'IN_PROGRESS' || ticket.status === 'ON_HOLD') sections.inProgress.push(ticket);
    else if (ticket.status === 'ASSIGNED') sections.toStart.push(ticket);
  }
  sections.sentBack.sort(byDue);
  sections.inProgress.sort(byDue);
  sections.toStart.sort(byDue);
  return sections;
}

/** AC-7: "Sent back 2 times" when the server's count (AC-36) is above 1; hidden until it ships. */
export function sentBackTimes(ticket: Pick<TicketView, 'sendBackCount'>): string | null {
  return ticket.sendBackCount && ticket.sendBackCount > 1 ? `Sent back ${ticket.sendBackCount} times` : null;
}

/** AC-7: the label beside the issue: Critical or High only. */
export function priorityTag(priority: string): 'Critical' | 'High' | null {
  if (priority === 'CRITICAL') return 'Critical';
  if (priority === 'HIGH') return 'High';
  return null;
}

function localDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export type DuePill = { tone: 'late' | 'soon'; text: string };

/**
 * AC-7: one right side value. Red when late ("2 days late", "Late" under a day), amber once the
 * server's `dueSoonAt` has passed ("Due today", "Due tomorrow", else the weekday). Phone clock
 * and time zone.
 */
export function duePill(
  ticket: Pick<TicketView, 'dueAt' | 'dueSoonAt' | 'status'>,
  now: Date = new Date(),
): DuePill | null {
  if (!ticket.dueAt || ticket.status === 'CLOSED' || ticket.status === 'CANCELLED') return null;
  // Spec 0049, AC-14: a held ticket's date waits for the hold; its lateness is the hold's own
  if (ticket.status === 'ON_HOLD') return null;
  const due = new Date(ticket.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  if (due.getTime() < now.getTime()) {
    const days = Math.floor((now.getTime() - due.getTime()) / DAY_MS);
    return { tone: 'late', text: days >= 1 ? `${days} ${days === 1 ? 'day' : 'days'} late` : 'Late' };
  }
  if (!ticket.dueSoonAt || new Date(ticket.dueSoonAt).getTime() > now.getTime()) return null;
  const dayDiff = Math.round((localDay(due) - localDay(now)) / DAY_MS);
  if (dayDiff <= 0) return { tone: 'soon', text: 'Due today' };
  if (dayDiff === 1) return { tone: 'soon', text: 'Due tomorrow' };
  return { tone: 'soon', text: formatWeekday(due, true) };
}

/** Spec 0049, AC-14: a hold is past its date. The server's `late` is as of its read, so the phone checks again. */
export function holdPastDate(hold: Pick<HoldShort, 'expectedAt' | 'late'>, now: Date): boolean {
  const expected = Date.parse(hold.expectedAt);
  return hold.late || (Number.isFinite(expected) && expected < now.getTime());
}

/**
 * How long a ticket has been late, in ms; 0 when it is not. One rule for Team (the count, a
 * mechanic's chip and the order) and the Late list, the server's `isLate`: Pending approval is
 * never late; On hold is late only past its hold's expected date (spec 0049, AC-14), never by
 * its due date; any other open ticket by its due date.
 */
export function lateMs(ticket: Pick<TicketView, 'dueAt' | 'status' | 'hold'>, now: Date = new Date()): number {
  if (ticket.status === 'CLOSED' || ticket.status === 'CANCELLED' || ticket.status === 'PENDING_APPROVAL') return 0;
  if (ticket.status === 'ON_HOLD') {
    const hold = ticket.hold;
    if (!hold || !holdPastDate(hold, now)) return 0;
    const expected = Date.parse(hold.expectedAt);
    return Math.max(1, Number.isFinite(expected) ? now.getTime() - expected : 0);
  }
  if (!ticket.dueAt) return 0;
  const due = Date.parse(ticket.dueAt);
  return Number.isFinite(due) ? Math.max(0, now.getTime() - due) : 0;
}

export type DueChip = { tone: 'late' | 'soon' | 'plain'; text: string };

/**
 * H3's due chip on the ticket header: always shown while the ticket is open and has a date.
 * "2 days late" (red), "Due today, 17:00" (amber; amber too once the due soon time passed),
 * "Due tomorrow, 17:00", "Due Fri, 17:00" within the week, else "Due 12 Dec".
 */
export function dueChip(
  ticket: Pick<TicketView, 'dueAt' | 'dueSoonAt' | 'status'>,
  now: Date = new Date(),
): DueChip | null {
  if (!ticket.dueAt || ticket.status === 'CLOSED' || ticket.status === 'CANCELLED') return null;
  // Spec 0049: the hold card says when it comes back
  if (ticket.status === 'ON_HOLD') return { tone: 'plain', text: 'Due paused' };
  const due = new Date(ticket.dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const pill = duePill(ticket, now);
  if (pill?.tone === 'late') return { tone: 'late', text: pill.text };
  const time = formatClock(due);
  const dayDiff = Math.round((localDay(due) - localDay(now)) / DAY_MS);
  const text =
    dayDiff <= 0
      ? `Due today, ${time}`
      : dayDiff === 1
        ? `Due tomorrow, ${time}`
        : dayDiff < 7
          ? `Due ${formatWeekday(due)}, ${time}`
          : `Due ${formatDay(due)}`;
  return { tone: pill || dayDiff <= 0 ? 'soon' : 'plain', text };
}

/** The header's late text ("2 days late"), or null. */
export function lateText(ticket: Pick<TicketView, 'dueAt' | 'dueSoonAt' | 'status'>, now: Date = new Date()): string | null {
  const pill = duePill(ticket, now);
  return pill?.tone === 'late' ? pill.text : null;
}

export type WaitingCard =
  | { kind: 'verification'; ticket: TicketView }
  | { kind: 'transfer'; ticket: TicketView; request: NonNullable<TicketDetail['transferRequest']> };

/**
 * AC-8: one card per job you wait on: yours in For verification, and tickets where your own
 * transfer request is pending (from the cached detail).
 */
export function waitingCards(
  mine: TicketView[],
  details: ReadonlyMap<string, TicketDetail>,
  userId: string,
): WaitingCard[] {
  const cards: WaitingCard[] = [];
  for (const ticket of mine) {
    if (ticket.status === 'FOR_VERIFICATION') {
      cards.push({ kind: 'verification', ticket });
      continue;
    }
    const request = details.get(ticket.id)?.transferRequest;
    if (request && request.status === 'PENDING' && request.requestedByUserId === userId) {
      cards.push({ kind: 'transfer', ticket, request });
    }
  }
  return cards;
}

/** "3.5 h", "1.0 h", "0.25 h": quarter hours keep their two decimals. */
/** A working day for hours entered by hand (Send for verification): 8 hours, never 24. */
export const WORKDAY_HOURS = 8;

/** Work hours as shown: "1.5 h", or from a working day on "2 d 3 h". */
export function hoursText(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  // QA: long jobs read in working days (1 d = 8 h), "2 d 3 h"; what is stored stays hours
  if (rounded >= WORKDAY_HOURS) {
    const days = Math.floor(rounded / WORKDAY_HOURS);
    const rest = Math.round((rounded - days * WORKDAY_HOURS) * 100) / 100;
    return rest > 0 ? `${days} d ${rest} h` : `${days} d`;
  }
  return Number.isInteger(rounded * 2) ? `${rounded.toFixed(1)} h` : `${rounded} h`;
}

/** AC-9: "Verified · 3.5 h" from the issues' hours, "Verified" alone when none. */
export function doneLine(ticket: Pick<TicketView, 'issues'>): string {
  const hours = (ticket.issues ?? []).reduce((sum, issue) => sum + (issue.hoursSpent ?? 0), 0);
  return hours > 0 ? `Verified · ${hoursText(hours)}` : 'Verified';
}

/** The local midnight of the Monday that starts `date`'s week. */
export function weekStart(date: Date): number {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - offset);
  return day.getTime();
}

export type DoneGroup = { title: 'This week' | 'Last week' | 'Earlier'; tickets: TicketView[] };

/** AC-9: newest `closedAt` first, grouped by week (weeks start Monday, phone's time zone). */
export function doneGroups(done: TicketView[], now: Date = new Date()): DoneGroup[] {
  const thisWeek = weekStart(now);
  const lastWeek = new Date(thisWeek);
  lastWeek.setDate(lastWeek.getDate() - 7);
  const groups: DoneGroup[] = [
    { title: 'This week', tickets: [] },
    { title: 'Last week', tickets: [] },
    { title: 'Earlier', tickets: [] },
  ];
  const sorted = [...done].sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  for (const ticket of sorted) {
    const closed = ticket.closedAt ? new Date(ticket.closedAt).getTime() : 0;
    if (closed >= thisWeek) groups[0].tickets.push(ticket);
    else if (closed >= lastWeek.getTime()) groups[1].tickets.push(ticket);
    else groups[2].tickets.push(ticket);
  }
  return groups.filter((group) => group.tickets.length > 0);
}

export type StepProgress = { ticked: number; total: number; next: string | null };

/** The ring and "Next: <first unticked step>" (AC-10, AC-13, AC-14). */
export function stepProgress(ticket: Pick<TicketView, 'issues'>): StepProgress {
  let ticked = 0;
  let total = 0;
  let next: string | null = null;
  for (const issue of ticket.issues ?? []) {
    for (const step of [...issue.steps].sort((a, b) => a.position - b.position)) {
      total += 1;
      if (step.checkedAt) ticked += 1;
      else if (next === null) next = step.text;
    }
  }
  return { ticked, total, next };
}

/**
 * AC-10: the working on bar's ticket: the one last opened or ticked on this phone while it is
 * still In progress, else the earliest due In progress ticket; none In progress hides the bar.
 */
export function workingOnTicket<T extends TicketView>(mine: T[], lastWorkedId: string | null): T | null {
  const inProgress = mine.filter((ticket) => ticket.status === 'IN_PROGRESS');
  if (inProgress.length === 0) return null;
  const last = lastWorkedId ? inProgress.find((ticket) => ticket.id === lastWorkedId) : undefined;
  return last ?? [...inProgress].sort(byDue)[0];
}

export type SearchTab = 'toDo' | 'waiting' | 'done';

/** Which tab a cached ticket belongs to in search (AC-12). */
export function searchTabOf(ticket: Pick<TicketView, 'status'>, lists: readonly string[]): SearchTab | null {
  if (ticket.status === 'CLOSED') return lists.includes('done') || lists.includes('history') ? 'done' : null;
  if (!lists.includes('mine')) return null;
  if (ticket.status === 'FOR_VERIFICATION') return 'waiting';
  if (['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD'].includes(ticket.status)) return 'toDo';
  return null;
}

const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '');

/** AC-12: plate, repair number and issue text, spaces and case ignored. */
export function matchesTicket(ticket: Pick<TicketView, 'vehiclePlate' | 'repairNumber' | 'issueDescription' | 'issues'>, term: string): boolean {
  const needle = squash(term.trim());
  if (!needle) return false;
  const haystack = [ticket.vehiclePlate, ticket.repairNumber, ticket.issueDescription, ...(ticket.issues ?? []).map((issue) => issue.description)];
  return haystack.some((text) => text && squash(text).includes(needle));
}

export type SearchResult = Record<SearchTab, TicketView[]>;

/**
 * AC-12: the cache search, grouped by tab. Online, the screen adds older closed tickets from
 * `GET /vrms/repairs/history?search=` under Done (`mergeServerDone`).
 */
export function searchCache(entries: { ticket: TicketView; lists: readonly string[] }[], term: string): SearchResult {
  const result: SearchResult = { toDo: [], waiting: [], done: [] };
  const seen = new Set<string>();
  for (const { ticket, lists } of entries) {
    if (seen.has(ticket.id) || !matchesTicket(ticket, term)) continue;
    const tab = searchTabOf(ticket, lists);
    if (!tab) continue;
    seen.add(ticket.id);
    result[tab].push(ticket);
  }
  return result;
}

/**
 * AC-12: the server's closed history hits join Done without repeating a cached one. History also
 * holds cancelled tickets, which were never verified, so they stay out of Done.
 */
export function mergeServerDone(result: SearchResult, serverHits: TicketView[]): SearchResult {
  const ids = new Set([...result.toDo, ...result.waiting, ...result.done].map((ticket) => ticket.id));
  return { ...result, done: [...result.done, ...serverHits.filter((hit) => hit.status === 'CLOSED' && !ids.has(hit.id))] };
}

/**
 * A search row's text line: the issue, else the first issue's text. A history hit from the
 * server carries neither (its rows have no issues), so its line is the repair number.
 */
export function searchLine(ticket: Pick<TicketView, 'issueDescription' | 'issues' | 'repairNumber'>): string {
  return issueText(ticket.issueDescription || ticket.issues?.find((issue) => issue.description)?.description || '') || ticket.repairNumber || '';
}
