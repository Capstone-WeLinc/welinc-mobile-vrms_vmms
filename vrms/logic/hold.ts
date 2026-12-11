import type { HoldDetail, HoldPart, HoldShort, TicketDetail, TicketView, VrmsPermissions } from '../types';
import { dueAtOf, type DuePick } from './chiefActions';
import { hasKey } from './permissions';

// VRMS spec 0049 on the phone (AC-22, AC-23): pure rules for holds. They follow the web's
// features/repair/lib/hold.ts so both say the same; the server checks every rule again.

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** AC-5: the expected date is at most 60 days after the hold's start. */
export const HOLD_MAX_DAYS = 60;
export const HOLD_NOTE_MAX = 500;
/** AC-9 and AC-13: a reject or date change reason, 5 to 500 characters. */
export const HOLD_REASON_MIN = 5;
export const HOLD_REASON_MAX = 500;
export const PART_NAME_MAX = 100;
export const PART_SUPPLIER_MAX = 100;
export const PART_QTY_MAX = 999;

export type HoldReasonOption = { id: string; name: string; code?: string | null };

/**
 * AC-1: the rules read the reason's `code`. A server without `code` on the lookup still names
 * the four built in reasons, so their names stand in for it.
 */
const CODE_BY_NAME: Record<string, string> = {
  'waiting for parts': 'parts',
  'waiting for approval': 'approval',
  'waiting for a tool or equipment': 'tool',
  other: 'other',
};

export function reasonCode(reason: HoldReasonOption | null | undefined): string | null {
  if (!reason) return null;
  if (reason.code !== undefined && reason.code !== null) return reason.code;
  return CODE_BY_NAME[reason.name.trim().toLowerCase()] ?? null;
}

export const needsParts = (code: string | null | undefined) => code === 'parts';
export const needsNote = (code: string | null | undefined) => code === 'other';

/** AC-22: the quick picks, Tomorrow 08:00 and In 3 days 08:00; Pick a date opens the calendar. */
export const HOLD_QUICK_PICKS: { id: string; name: string; pick: DuePick }[] = [
  { id: 'tomorrow', name: 'Tomorrow 08:00', pick: { offset: 1, minutes: 8 * 60 } },
  { id: 'three', name: 'In 3 days 08:00', pick: { offset: 3, minutes: 8 * 60 } },
];

/** AC-5: the date's error, or null. `start` is when the hold starts (the tap). */
export function expectedAtError(expected: Date | null, start: Date): string | null {
  if (!expected || !Number.isFinite(expected.getTime())) return 'Pick when work can go on.';
  if (expected.getTime() <= start.getTime()) return 'Pick a time after now.';
  if (expected.getTime() - start.getTime() > HOLD_MAX_DAYS * DAY_MS) return `Pick a date within ${HOLD_MAX_DAYS} days.`;
  return null;
}

export function expectedAtOf(pick: DuePick, now: Date): Date {
  return dueAtOf(pick, now);
}

export type HoldPartDraft = { key: string; name: string; quantity: string; supplier: string };

/** AC-5: each row's error, or null. */
export function partRowError(row: HoldPartDraft): string | null {
  const name = row.name.trim();
  if (!name) return 'Name the part.';
  if (name.length > PART_NAME_MAX) return `At most ${PART_NAME_MAX} characters.`;
  const qty = Number(row.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > PART_QTY_MAX) return `Quantity 1 to ${PART_QTY_MAX}.`;
  if (row.supplier.trim().length > PART_SUPPLIER_MAX) return `Supplier at most ${PART_SUPPLIER_MAX} characters.`;
  return null;
}

/** AC-5: the note is required for Other, at most 500 characters. */
export function holdNoteError(code: string | null, note: string): string | null {
  if (note.trim().length > HOLD_NOTE_MAX) return `At most ${HOLD_NOTE_MAX} characters.`;
  if (needsNote(code) && !note.trim()) return 'Say why, for Other.';
  return null;
}

/** AC-9 and AC-13: a reason of 5 to 500 characters. */
export function holdReasonError(reason: string): string | null {
  const length = reason.trim().length;
  if (length < HOLD_REASON_MIN) return `At least ${HOLD_REASON_MIN} characters.`;
  if (length > HOLD_REASON_MAX) return `At most ${HOLD_REASON_MAX} characters.`;
  return null;
}

/** The queued body (without `lastUpdatedAt`): parts trimmed, only for a parts hold. */
export function holdStartBody(input: { reasonId: string; code: string | null; note: string; expectedAt: Date; parts: HoldPartDraft[]; at: Date }) {
  const note = input.note.trim();
  return {
    reasonId: input.reasonId,
    ...(note ? { note } : {}),
    expectedAt: input.expectedAt.toISOString(),
    parts: needsParts(input.code)
      ? input.parts.map((row) => ({
          name: row.name.trim(),
          quantity: Number(row.quantity),
          ...(row.supplier.trim() ? { supplier: row.supplier.trim() } : {}),
        }))
      : [],
    clockAt: input.at.toISOString(),
  };
}

/** The open hold in full, only on the single ticket answer. */
export function detailHold(ticket: Pick<TicketView, 'hold' | 'status'> | null | undefined): HoldDetail | null {
  const hold = ticket?.hold;
  return ticket?.status === 'ON_HOLD' && hold && 'id' in hold ? hold : null;
}

/** AC-14: past its expected date. The server's `late` is as of its read, so the phone checks again. */
export function holdIsLate(hold: Pick<HoldShort, 'expectedAt' | 'late'>, now: Date): boolean {
  const expected = Date.parse(hold.expectedAt);
  return hold.late || (Number.isFinite(expected) && expected < now.getTime());
}

/** AC-14: "Parts late" for a parts hold, "Hold past its date" for any other. */
export function lateLabel(code: string | null | undefined): string {
  return needsParts(code) ? 'Parts late' : 'Hold past its date';
}

/** A list row has no reason code; its name stands in (AC-1's fallback). */
function listCode(hold: HoldShort | HoldDetail): string | null {
  return 'reasonCode' in hold ? hold.reasonCode : reasonCode({ id: '', name: hold.reasonName });
}

/** "Thu", "tomorrow", "today" or "12 Dec", for the back date. */
export function shortDay(at: string, now: Date): string {
  const day = new Date(at);
  if (Number.isNaN(day.getTime())) return '';
  const local = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((local(day) - local(now)) / DAY_MS);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff > 1 && diff < 7) return day.toLocaleDateString('en-GB', { weekday: 'short' });
  return day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** AC-22, My tickets: "On hold · back Thu", or the late label once past the date. */
export function holdRowText(ticket: Pick<TicketView, 'status' | 'hold'>, now: Date): string | null {
  if (ticket.status !== 'ON_HOLD') return null;
  const hold = ticket.hold;
  if (!hold) return 'On hold';
  if (holdIsLate(hold, now)) return lateLabel(listCode(hold));
  return `On hold · back ${shortDay(hold.expectedAt, now)}`;
}

/** "2 d 5 h", "3 h", "40 m". */
export function heldFor(startedAt: string, now: Date): string {
  const start = Date.parse(startedAt);
  const minutes = Number.isFinite(start) ? Math.max(0, Math.floor((now.getTime() - start) / MINUTE_MS)) : 0;
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return `${hours} h`;
  return `${minutes % 60} m`;
}

/** "Thu 09:40", "today 09:40", "12 Dec 09:40". */
export function dayTime(at: string, now: Date): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const local = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((local(date) - local(now)) / DAY_MS);
  if (diff === 0) return `today ${time}`;
  if (diff === 1) return `tomorrow ${time}`;
  if (diff === -1) return `yesterday ${time}`;
  if (Math.abs(diff) < 7) return `${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`;
}

/** AC-22: the hold card's lines. */
export function holdCardText(hold: HoldDetail, now: Date) {
  const late = holdIsLate(hold, now);
  return {
    title: `On hold, ${hold.reasonName.toLowerCase()}`,
    since: `Since ${dayTime(hold.startedAt, now)} (${heldFor(hold.startedAt, now)})`,
    back: `Back ${dayTime(hold.expectedAt, now)}`,
    pending: hold.decision === 'PENDING' ? 'Waiting for the Chief to confirm' : null,
    late: late ? lateLabel(hold.reasonCode) : null,
  };
}

/**
 * AC-5 and AC-22: Put on hold shows on an In progress ticket for an approver, or for a mechanic
 * assigned to it with ticket.work (the web's canPutOnHold).
 */
export function canPutOnHold(
  ticket: Pick<TicketDetail, 'status' | 'hold' | 'can' | 'mechanics'>,
  userId: string,
  permissions: VrmsPermissions | null,
): boolean {
  if (ticket.status !== 'IN_PROGRESS' || ticket.hold) return false;
  if (hasKey(permissions, 'ticket.hold.approve')) return true;
  return Boolean(ticket.can?.work) && ticket.mechanics.some((one) => one.id === userId);
}

/** AC-23: "Hold on NBT 6340 from Ana, waiting for parts". */
export function toCheckHoldText(plate: string, requestedByName: string, reasonName: string): string {
  return `Hold on ${plate} from ${requestedByName}, ${reasonName.toLowerCase()}`;
}

/**
 * AC-23: one row of the chief's holds to decide (`GET /vrms/holds/to-decide`). The fallback from
 * the On hold list has no hold id or requester yet; the sheet reads them from the ticket.
 */
export type HoldToDecideItem = {
  holdId: string | null;
  ticketId: string;
  plate: string;
  reasonName: string;
  reasonCode?: string | null;
  requestedByName: string | null;
  startedAt: string;
  endedAt: string | null;
  expectedAt: string | null;
  late: boolean;
  parts?: HoldPart[];
};

/** The fallback: the On hold list's rows whose hold nobody decided yet, oldest first. */
export function holdsFromOnHoldView(rows: TicketView[]): HoldToDecideItem[] {
  return rows
    .filter((row) => row.status === 'ON_HOLD' && row.hold?.decision === 'PENDING')
    .map((row) => ({
      holdId: row.hold && 'id' in row.hold ? row.hold.id : null,
      ticketId: row.id,
      plate: row.vehiclePlate,
      reasonName: row.hold!.reasonName,
      requestedByName: row.hold && 'requestedByName' in row.hold ? row.hold.requestedByName : null,
      startedAt: row.hold!.startedAt,
      endedAt: null,
      expectedAt: row.hold!.expectedAt,
      late: row.hold!.late,
    }))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** The hold a sheet decides, from the ticket: the open one if undecided, else the ended one. */
export function holdToDecideOf(ticket: Pick<TicketDetail, 'hold' | 'status' | 'holdToDecide'>): { id: string; requestedByName: string; ended: boolean } | null {
  const open = detailHold(ticket);
  if (open && open.decision === 'PENDING' && open.canConfirm) return { id: open.id, requestedByName: open.requestedByName, ended: false };
  if (ticket.holdToDecide) return { id: ticket.holdToDecide.id, requestedByName: ticket.holdToDecide.requestedByName, ended: true };
  return null;
}

/** AC-23's row text; the fallback row has no requester yet, so it says the mechanic. */
export function toCheckRowText(item: Pick<HoldToDecideItem, 'plate' | 'requestedByName' | 'reasonName'>): string {
  return toCheckHoldText(item.plate, item.requestedByName ?? 'the mechanic', item.reasonName);
}

/** A refused decision, in the chief's words; `refresh` when the list should be read again. */
export function holdDecisionFailure(status: number | null, code: string | null, message: string | null): { kind: 'show' | 'refresh'; message: string } {
  if (status === null) return { kind: 'show', message: 'Decisions need a connection' };
  if (code === 'HOLD_DECIDED') return { kind: 'refresh', message: 'Someone already decided this hold' };
  if (code === 'OWN_HOLD') return { kind: 'show', message: 'You can’t decide your own hold' };
  if (status === 404) return { kind: 'refresh', message: 'This hold is gone' };
  if (status === 409) return { kind: 'refresh', message: 'This ticket changed. It has been reloaded.' };
  return { kind: 'show', message: message ?? 'That didn’t go through. Try again.' };
}
