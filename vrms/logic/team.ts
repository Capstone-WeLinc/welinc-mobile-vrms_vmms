import { issueText } from './issueText';
import type { TicketView } from '../types';
import type { RosterRow } from './decisions';
import { statusLabel } from './moves';
import { byDue } from './myTickets';

// D4b M1: the chief's Team part, worked out from the same two reads as the web chief dashboard:
// every open ticket and the mechanic roster, joined on the mechanic id (never the name).

export type TeamTicket = Pick<
  TicketView,
  'id' | 'vehiclePlate' | 'issueDescription' | 'status' | 'priority' | 'dueAt' | 'dueSoonAt' | 'statusChangedAt' | 'createdAt' | 'updatedAt' | 'mechanics' | 'transferPending'
> &
  Partial<Pick<TicketView, 'garage' | 'garageLocation' | 'repairNumber' | 'can' | 'vehicleModel'>>;

/** What the phone keeps of an open ticket for Team. */
export function teamTicket(ticket: TicketView): TeamTicket {
  const { id, vehiclePlate, issueDescription, status, priority, dueAt, dueSoonAt, statusChangedAt, createdAt, updatedAt, mechanics, transferPending, garage, garageLocation, repairNumber, can, vehicleModel } = ticket;
  return { id, vehiclePlate, issueDescription: issueText(issueDescription), status, priority, dueAt, dueSoonAt, statusChangedAt, createdAt, updatedAt, mechanics, transferPending, garage, garageLocation, repairNumber, can, vehicleModel };
}

export type TeamTone = 'late' | 'soon' | 'ok' | 'plain';
export type TeamPerson = { id: string; name: string; chip: { text: string; tone: TeamTone }; line: string; jobs: TeamTicket[] };
export type Team = {
  stats: { open: number; late: number; nobody: number; free: number };
  nobody: TeamTicket[];
  people: TeamPerson[];
};

/** At an outside shop or waiting for its approval: off the mechanics on purpose. */
const AWAY = ['OUTSOURCED', 'PENDING_APPROVAL'];

function lateBy(ticket: TeamTicket, now: Date): number {
  if (!ticket.dueAt || ticket.status === 'PENDING_APPROVAL') return 0;
  return Math.max(0, now.getTime() - new Date(ticket.dueAt).getTime());
}

/** "Late 40 min", "Late 1 h 20 min", "Late 2 days" */
export function lateSpan(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return `Late ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `Late ${hours} h ${minutes % 60} min` : `Late ${hours} h`;
  const days = Math.floor(hours / 24);
  return `Late ${days} ${days === 1 ? 'day' : 'days'}`;
}

function chipOf(jobs: TeamTicket[], late: number, isActive: boolean): TeamPerson['chip'] {
  if (late > 0) return { text: lateSpan(late), tone: 'late' };
  if (!isActive) return { text: 'Not active', tone: 'soon' };
  if (jobs.length === 0) return { text: 'Free', tone: 'ok' };
  if (jobs.every((job) => job.status === 'ON_HOLD')) return { text: 'On hold', tone: 'soon' };
  return { text: jobs.length === 1 ? '1 job' : `${jobs.length} jobs`, tone: 'plain' };
}

/** `viewerId` is the chief's welinc-auth id: their own jobs sit in My work, never here. */
export function buildTeam(roster: RosterRow[], tickets: TeamTicket[], viewerId: string, now: Date = new Date()): Team {
  const rows = roster
    .filter((row) => row.authUserId !== viewerId)
    .map((row) => {
      const theirs = tickets.filter((ticket) => ticket.mechanics.some((one) => one.id === row.mechanicId)).sort(byDue);
      // A job sent to the chief no longer keeps its mechanic busy
      const jobs = theirs.filter((ticket) => ticket.status !== 'FOR_VERIFICATION' && !AWAY.includes(ticket.status));
      const checking = theirs.find((ticket) => ticket.status === 'FOR_VERIFICATION');
      const late = Math.max(0, ...jobs.map((job) => lateBy(job, now)));
      const line = jobs[0] ? `${jobs[0].vehiclePlate} · ${jobs[0].issueDescription}` : checking ? `${checking.vehiclePlate} waits for a check` : 'No open jobs';
      return { row, late, person: { id: row.mechanicId, name: row.name, chip: chipOf(jobs, late, row.isActive), line, jobs } };
    })
    .filter(({ row, person }) => person.jobs.length > 0 || (row.isActive && row.assignable))
    .sort((a, b) => b.late - a.late || b.person.jobs.length - a.person.jobs.length || a.row.name.localeCompare(b.row.name));
  const nobody = tickets.filter((ticket) => ticket.mechanics.length === 0 && !AWAY.includes(ticket.status)).sort(byDue);
  return {
    stats: {
      open: tickets.length,
      late: tickets.filter((ticket) => lateBy(ticket, now) > 0).length,
      nobody: nobody.length,
      free: rows.filter(({ row, person }) => row.isActive && person.jobs.length === 0).length,
    },
    nobody,
    people: rows.map(({ person }) => person),
  };
}

/** A job's state under its mechanic: "In progress · asked to hand over". */
export function jobState(ticket: Pick<TeamTicket, 'status' | 'transferPending'>): string {
  return [statusLabel(ticket.status), ticket.transferPending ? 'asked to hand over' : ''].filter(Boolean).join(' · ');
}

/** A row of `GET /vrms/repairs/history`; the last two are absent until the server sends them. */
export type CheckedRow = {
  id: string;
  vehiclePlate: string;
  vehicleModel: string;
  verifiedAt: string | null;
  closedAt: string | null;
  issueDescription?: string | null;
  mechanics?: { id: string; name: string }[];
};

/** "Ana · verified by you 11:20" today, "… 2 Dec" before that. */
export function checkedLine(row: CheckedRow, now: Date = new Date()): string {
  const at = row.verifiedAt ?? row.closedAt;
  const date = at ? new Date(at) : null;
  const when = !date
    ? ''
    : date.toDateString() === now.toDateString()
      ? ` ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
      : ` ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const who = (row.mechanics ?? []).map((one) => one.name.trim().split(/\s+/)[0]).join(', ');
  return who ? `${who} · verified by you${when}` : `Verified by you${when}`;
}
