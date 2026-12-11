import { cleanStep, type ChecklistPayload, type FixReason } from '../sync/replayRules';
import type { TicketDetail, TicketIssue, TicketStep } from '../types';
import { WORKDAY_HOURS } from './myTickets';

// VRMS spec 0035 child 0002: the phone's field rules and the bodies it sends, for the send flow
// (S2), Edit steps (E2), Ask for a transfer (X1), Return, Verify and close (V1) and Reject.
// The server checks again; these give the inline errors before a round trip.

const between = (text: string, min: number, max: number) => {
  const length = text.trim().length;
  return length >= min && length <= max;
};

// --- Send for verification (AC-19) ---

export type SendIssueForm = { followedKnownFix: boolean; whatFixedIt: string; hours: number | null; notFollowedReason?: FixReason | null };

export const HOURS_MIN = 0.25;
export const HOURS_MAX = 200;
export const HOURS_STEP = 0.25;

/** A quarter hour stepper: up from empty starts at 0.25, down from 0.25 empties it. */
export function stepHours(current: number | null, direction: 1 | -1): number | null {
  if (current === null) return direction === 1 ? HOURS_MIN : null;
  const next = Math.round((current + direction * HOURS_STEP) * 4) / 4;
  if (next < HOURS_MIN) return null;
  return Math.min(next, HOURS_MAX);
}

/** The quick hours beside the stepper: most repairs are one of these. */
export const HOURS_QUICK = [0.5, 1, 2, 4, 8] as const;

/**
 * The quick hours for an issue: with a known fix's typical hours, about half, typical and one and
 * a half times (quarter hours, each once, at least 0.25); otherwise the common values.
 */
export function hoursQuick(typicalHours: number | null | undefined): number[] {
  if (typicalHours == null || !Number.isFinite(typicalHours) || typicalHours <= 0) return [...HOURS_QUICK];
  const picks = [0.5, 1, 1.5].map((factor) => Math.min(Math.max(Math.round(typicalHours * factor * 4) / 4, HOURS_MIN), HOURS_MAX));
  return [...new Set(picks)];
}

/** The known fix's typical hours (from closed jobs), else its estimate. */
export function typicalHoursOf(issue: Pick<TicketIssue, 'knowledgeEntry'>): number | null {
  return issue.knowledgeEntry?.typicalHours ?? issue.knowledgeEntry?.estimatedHours ?? null;
}

/** QA (hours in days): the entered hours as whole working days and the hours left (1 d = 8 h). */
export function splitDays(hours: number | null): { days: number; hours: number } {
  if (hours == null || hours <= 0) return { days: 0, hours: 0 };
  const days = Math.floor(hours / WORKDAY_HOURS);
  return { days, hours: Math.round((hours - days * WORKDAY_HOURS) * 4) / 4 };
}

/** Days and hours back to the hours that are sent; null when both are 0. Capped at the server's 200 h. */
export function joinDays(days: number, hours: number): number | null {
  const total = Math.round((Math.max(0, Math.floor(days)) * WORKDAY_HOURS + Math.max(0, hours)) * 4) / 4;
  if (total <= 0) return null;
  return Math.min(Math.max(total, HOURS_MIN), HOURS_MAX);
}

/** The day stepper: a working day more or less, keeping the hours part. */
export function stepDays(current: number | null, direction: 1 | -1): number | null {
  const parts = splitDays(current);
  if (direction === -1 && parts.days === 0) return current;
  return joinDays(parts.days + direction, parts.hours);
}

/** The most whole days the server's 200 h allows. */
export const DAYS_MAX = Math.floor(HOURS_MAX / WORKDAY_HOURS);

/** A typed days value: whole days from 0 to DAYS_MAX; null when not a number. */
export function parseDays(text: string): number | null {
  const value = Number(text.trim());
  if (!text.trim()) return 0;
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), DAYS_MAX);
}

/** A typed hours value, rounded to a quarter hour; null when it is empty or not a number. */
export function parseHours(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  if (!text.trim() || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(Math.max(Math.round(value * 4) / 4, HOURS_MIN), HOURS_MAX);
}

/** "What fixed it" written from the ticked steps, whole steps only, up to 500 characters. */
export function fixedFromSteps(steps: Pick<TicketStep, 'text' | 'checkedAt' | 'position'>[]): string {
  let text = '';
  for (const step of [...steps].sort((a, b) => a.position - b.position)) {
    const part = step.text.trim().replace(/[.;]+$/, '');
    if (!step.checkedAt || !part) continue;
    const next = text ? `${text}; ${part.charAt(0).toLowerCase()}${part.slice(1)}` : part;
    if (next.length > 500) break;
    text = next;
  }
  return text;
}

/** What an issue's page opens with: what was sent last time, else the ticked steps (and logged hours). */
export function startSendForm(
  issue: Pick<TicketIssue, 'steps' | 'resolutionNote' | 'hoursSpent' | 'followedKnownFix'>,
  suggestedHours: number | null = null,
): SendIssueForm {
  return {
    followedKnownFix: Boolean(issue.followedKnownFix),
    whatFixedIt: issue.resolutionNote?.trim() || fixedFromSteps(issue.steps),
    hours: issue.hoursSpent ?? suggestedHours ?? null,
  };
}

/** Same values as far as the person can tell: the text compares trimmed. */
export function sameSendForm(a: SendIssueForm, b: SendIssueForm): boolean {
  return a.followedKnownFix === b.followedKnownFix && (a.notFollowedReason ?? null) === (b.notFollowedReason ?? null) && a.hours === b.hours && a.whatFixedIt.trim() === b.whatFixedIt.trim();
}

/** "What fixed it" is 5 to 500, required unless the known fix was followed (linked issues only). */
export function sendIssueError(issue: Pick<TicketIssue, 'knowledgeEntry'>, form: SendIssueForm): string | null {
  const followed = Boolean(issue.knowledgeEntry) && form.followedKnownFix;
  const text = form.whatFixedIt.trim();
  if (!text && followed) return null;
  if (text.length < 5) return 'Say what fixed it, in at least 5 characters.';
  if (text.length > 500) return 'Keep it to 500 characters';
  return null;
}

/** The status move's body: each issue's resolution, as the web's send sends it (spec 0014 M4). */
export function sendBody(issues: Pick<TicketIssue, 'id' | 'knowledgeEntry'>[], forms: Record<string, SendIssueForm>) {
  return {
    status: 'FOR_VERIFICATION',
    resolutions: issues.map((issue) => {
      const form = forms[issue.id];
      const followed = Boolean(issue.knowledgeEntry) && Boolean(form?.followedKnownFix);
      return {
        issueId: issue.id,
        ...(form?.whatFixedIt.trim() ? { resolutionNote: form.whatFixedIt.trim() } : {}),
        ...(form?.hours != null ? { hoursSpent: form.hours } : {}),
        ...(issue.knowledgeEntry ? { followedKnownFix: followed } : {}),
        // Spec 0044 AC-33: the optional one tap reason, only when the fix was not followed
        ...(issue.knowledgeEntry && !followed && form?.notFollowedReason ? { notFollowedReason: form.notFollowedReason } : {}),
      };
    }),
  };
}

// --- Edit steps (AC-22) ---

export const STEPS_MAX = 20;
export const STEP_MIN = 3;
export const STEP_MAX = 300;

export type DraftStep = { key: string; id?: string; text: string };

export function draftFrom(steps: TicketStep[]): DraftStep[] {
  return [...steps].sort((a, b) => a.position - b.position).map((step) => ({ key: step.id, id: step.id, text: step.text }));
}

export function stepError(text: string): string | null {
  const length = text.trim().replace(/\s+/g, ' ').length;
  if (length < STEP_MIN) return 'At least 3 characters';
  if (length > STEP_MAX) return 'Keep it to 300 characters';
  return null;
}

/** The count on the "Save N changes" bar: added, removed, reworded and moved steps. */
export function changeCount(original: TicketStep[], draft: DraftStep[]): number {
  const before = draftFrom(original);
  const beforeById = new Map(before.map((step, index) => [step.id, { step, index }]));
  const kept = draft.filter((step) => step.id && beforeById.has(step.id));
  let count = draft.length - kept.length;
  count += before.filter((step) => !draft.some((d) => d.id === step.id)).length;
  const keptOrder = before.filter((step) => kept.some((k) => k.id === step.id)).map((step) => step.id);
  kept.forEach((step, index) => {
    const original = beforeById.get(step.id)!.step;
    if (original.text.trim() !== step.text.trim()) count += 1;
    else if (keptOrder[index] !== step.id) count += 1;
  });
  return count;
}

/** "Save these changes? 1 ticked step will lose its tick." when a ticked step is reworded or removed. */
export function tickedLost(original: TicketStep[], draft: DraftStep[]): number {
  return original.filter((step) => {
    if (!step.checkedAt) return false;
    const now = draft.find((d) => d.id === step.id);
    return !now || now.text.trim() !== step.text.trim();
  }).length;
}

/** The issue as Edit steps opens it. `after` is set when it starts from an edit still on this phone. */
export type EditBase = TicketIssue & Pick<ChecklistPayload, 'after'>;

/** A step the server has no id for yet, by its place in the waiting edit. */
const WAITING_ID = 'waiting-';

/** AC-22: a new edit starts from the last one still waiting to send, not from the server's older steps. */
export function editBase(issue: TicketIssue, waiting: { payload: string; created_at: string } | undefined): EditBase {
  if (!waiting) return issue;
  const queued = JSON.parse(waiting.payload) as ChecklistPayload;
  return {
    ...issue,
    checklistVersion: queued.checklistVersion,
    after: queued.steps.map(({ id, text }) => ({ ...(id ? { id } : {}), text })),
    steps: queued.steps.map((step, index) => {
      const stored = issue.steps.find((one) => one.id === step.id);
      const same = Boolean(stored) && cleanStep(stored!.text) === cleanStep(step.text);
      return {
        id: step.id ?? `${WAITING_ID}${index}`,
        position: index + 1,
        text: step.text,
        checkedAt: same ? stored!.checkedAt : null,
        origin: stored ? stored.origin : 'ADDED',
        editedAt: same ? stored!.editedAt : stored ? waiting.created_at : null,
      };
    }),
  };
}

export function checklistPayload(issue: Pick<EditBase, 'id' | 'checklistVersion' | 'after'>, draft: DraftStep[]): ChecklistPayload {
  return {
    issueId: issue.id,
    checklistVersion: issue.checklistVersion ?? 0,
    steps: draft.map((step) => {
      const text = step.text.trim();
      if (step.id?.startsWith(WAITING_ID)) return { from: Number(step.id.slice(WAITING_ID.length)), text };
      return { ...(step.id ? { id: step.id } : {}), text };
    }),
    ...(issue.after ? { after: issue.after } : {}),
  };
}

// --- Transfer, Return, Reject (AC-21, AC-27, AC-29) ---

export const NOTE_MAX = 500;

export function transferBody(input: { reasonId: string; note: string; suggestedMechanicId: string | null }) {
  const note = input.note.trim();
  return {
    reasonId: input.reasonId,
    ...(note ? { note } : {}),
    ...(input.suggestedMechanicId ? { suggestedMechanicId: input.suggestedMechanicId } : {}),
  };
}

/** The server's reason key for Other is its name lowercased; Other needs a note (spec 0034, AC-2). */
export function isOtherReason(name: string | null | undefined): boolean {
  return (name ?? '').trim().toLowerCase() === 'other';
}

export function transferNoteError(reasonName: string | null | undefined, note: string): string | null {
  return isOtherReason(reasonName) && note.trim().length === 0 ? 'Say why when the reason is Other' : null;
}

/** Return remarks and a Reject reason: 5 to 500, required. */
export function remarksError(text: string): string | null {
  return between(text, 5, 500) ? null : text.trim().length < 5 ? 'Write at least 5 characters' : 'Keep it to 500 characters';
}

export function returnBody(remarks: string, updatedAt: string) {
  return { status: 'IN_PROGRESS', remarks: remarks.trim(), lastUpdatedAt: updatedAt };
}

// --- Verify and close (AC-28) ---

export const ODOMETER_MAX = 9_999_999;
export const ESTIMATE_MAX = 99_999_999.99;

export type CloseForm = {
  outcome: 'REPAIRED' | 'BEYOND_REPAIR';
  beyondRepairReason: string;
  estimatedRepairCost: string;
  closingOdometer: string;
  partsCost: string;
  laborCost: string;
};

export type CloseShape = { showsOutcome: boolean; costs: 'none' | 'edit' | 'blocked' };

/** Which parts of the sheet show, from `truckInVmms`, the close move's `needs` and `can.editCosts`. */
export function closeShape(ticket: Pick<TicketDetail, 'truckInVmms' | 'moves' | 'can'>): CloseShape {
  const close = ticket.moves.find((move) => move.to === 'CLOSED');
  const needsCosts = close?.needs === 'costs';
  return {
    showsOutcome: Boolean(ticket.truckInVmms),
    costs: !needsCosts ? 'none' : ticket.can?.editCosts ? 'edit' : 'blocked',
  };
}

const MONEY = /^\d+(\.\d{1,2})?$/;

function moneyError(text: string, max: number, required: boolean): string | null {
  const value = text.trim().replace(/,/g, '');
  if (!value) return required ? 'Enter an amount' : null;
  if (!MONEY.test(value)) return 'Pesos with up to 2 decimals';
  if (Number(value) > max) return 'That amount is too large';
  return null;
}

export type CloseErrors = Partial<Record<keyof CloseForm, string>>;

/** The closing odometer is required on the phone: a whole number from the opening reading up. */
export function closeErrors(form: CloseForm, shape: CloseShape, openingOdometer: number): CloseErrors {
  const errors: CloseErrors = {};
  const odometer = form.closingOdometer.trim().replace(/,/g, '');
  if (!/^\d+$/.test(odometer)) errors.closingOdometer = 'Enter the reading in whole km';
  else if (Number(odometer) < openingOdometer) errors.closingOdometer = `It came in at ${openingOdometer.toLocaleString('en-US')} km`;
  else if (Number(odometer) > ODOMETER_MAX) errors.closingOdometer = 'That reading is too large';
  if (shape.showsOutcome && form.outcome === 'BEYOND_REPAIR') {
    const reason = remarksError(form.beyondRepairReason);
    if (reason) errors.beyondRepairReason = reason;
    const estimate = moneyError(form.estimatedRepairCost, ESTIMATE_MAX, false);
    if (estimate) errors.estimatedRepairCost = estimate;
  }
  if (shape.costs === 'edit') {
    const parts = moneyError(form.partsCost, ESTIMATE_MAX, true);
    if (parts) errors.partsCost = parts;
    const labour = moneyError(form.laborCost, ESTIMATE_MAX, true);
    if (labour) errors.laborCost = labour;
  }
  return errors;
}

/** True once anything differs from what the form opened with (asks before discarding). */
export function closeFormDirty(start: CloseForm, form: CloseForm): boolean {
  return (Object.keys(start) as (keyof CloseForm)[]).some((key) => start[key].trim() !== form[key].trim());
}

/** "+38 km since it came in", or null while the reading isn't a number at or above the opening. */
export function distanceLine(closing: string, opening: number): string | null {
  const value = closing.trim().replace(/,/g, '');
  if (!/^\d+$/.test(value) || Number(value) < opening) return null;
  return `+${(Number(value) - opening).toLocaleString('en-US')} km since it came in`;
}

const money = (text: string) => Number(text.trim().replace(/,/g, ''));

export function closeBody(form: CloseForm, shape: CloseShape, updatedAt: string) {
  const beyond = shape.showsOutcome && form.outcome === 'BEYOND_REPAIR';
  return {
    status: 'CLOSED',
    lastUpdatedAt: updatedAt,
    closingOdometer: Number(form.closingOdometer.trim().replace(/,/g, '')),
    ...(shape.costs === 'edit' ? { partsCost: money(form.partsCost), laborCost: money(form.laborCost) } : {}),
    ...(shape.showsOutcome ? { closeOutcome: form.outcome } : {}),
    ...(beyond ? { beyondRepairReason: form.beyondRepairReason.trim() } : {}),
    ...(beyond && form.estimatedRepairCost.trim() ? { estimatedRepairCost: money(form.estimatedRepairCost) } : {}),
  };
}

// --- AC-21: the Suggest someone picker (type to search, likely people first) ---

/**
 * A row of `GET /vrms/mechanics/available`. For callers who can't assign (mechanics) the server
 * sends email, authUserId and openCount as null; id, name, isAvailable and busy always come.
 */
export type PickPerson = { id: string; name: string; email?: string | null; authUserId?: string | null; openCount: number | null; busy: boolean; isAvailable?: boolean };

/**
 * "On a job" or "Free now": the line under a person in a mechanic's picker. A mechanic sees only
 * whether a coworker is free, never their open job count (R9 privacy); the chief's pickers show
 * counts. It reads busy (isAvailable when busy is missing), never openCount, so a null count is
 * never taken as free.
 */
export function personLoad(person: Pick<PickPerson, 'busy' | 'isAvailable'>): string {
  const busy = typeof person.busy === 'boolean' ? person.busy : person.isAvailable === false;
  return busy ? 'On a job' : 'Free now';
}

/** Fewer open jobs first; an unknown (null) count never counts as 0, so it ties with everyone. */
function byOpenCount(a: PickPerson, b: PickPerson): number {
  return a.openCount === null || b.openCount === null ? 0 : a.openCount - b.openCount;
}

/** Lower case without accents, so "jose" finds "José". */
function folded(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** A name search: every typed word is in the name, in any order. Names only, never contact details. */
export function nameMatches(name: string, query: string): boolean {
  const words = folded(query).split(/\s+/).filter(Boolean);
  const target = folded(name);
  return words.every((word) => target.includes(word));
}

/**
 * The rows a picker shows for a search (R9): the matches, plus the rows kept on screen whatever is
 * typed (those picked or on the job now, so a search never hides a tick), in the given order.
 */
export function searchByName<T extends { name: string }>(rows: readonly T[], query: string, keep: (row: T) => boolean = () => false): T[] {
  if (!query.trim()) return [...rows];
  return rows.filter((row) => keep(row) || nameMatches(row.name, query));
}

function matches(person: PickPerson, query: string): boolean {
  return nameMatches(person.name, query);
}

/**
 * The picker's rows. With no search: a short "Suggested" list, people you suggested before
 * first (newest first), then people who share your jobs, then whoever is least loaded. With a
 * search: everyone whose name holds it (R9: names only), in the same order. The server has no garage per
 * mechanic, so likely people come from this phone's own history.
 */
export function rankPeople(
  people: PickPerson[],
  query: string,
  recentIds: readonly string[],
  coworkerIds: ReadonlySet<string>,
  limit = 6,
): { searching: boolean; rows: PickPerson[] } {
  const searching = query.trim().length > 0;
  const rank = (person: PickPerson): number => {
    const recent = recentIds.indexOf(person.id);
    if (recent >= 0) return recent;
    if (coworkerIds.has(person.id)) return 100;
    return 200;
  };
  const rows = people
    .filter((person) => matches(person, query))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(a.busy) - Number(b.busy) ||
        byOpenCount(a, b) ||
        a.name.localeCompare(b.name),
    );
  return { searching, rows: searching ? rows.slice(0, 30) : rows.slice(0, limit) };
}

/** The suggested people kept on the phone: newest first, at most 5, no repeats. */
export function rememberPerson(recentIds: readonly string[], id: string): string[] {
  return [id, ...recentIds.filter((one) => one !== id)].slice(0, 5);
}
