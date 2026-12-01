import type { TicketIssue } from '../types';

// VRMS spec 0035, AC-9 and AC-10: the Send for verification sheet and checklist ticks. The
// server's rules (welinc-backend-vrms ticket-knowledge.ts, update-repair-status.dto.ts) checked
// here first so each error shows under its own field.

export type ResolutionDraft = { note: string; hours: string; followed: boolean };
export type DraftErrors = Record<string, { note?: string; hours?: string }>;

export const NOTE_MIN = 5;
export const NOTE_MAX = 500;
export const HOURS_MIN = 0.25;
export const HOURS_MAX = 200;

/** One draft per issue, starting from what was sent last time (a ticket sent back keeps it). */
export function initialDrafts(issues: TicketIssue[]): Record<string, ResolutionDraft> {
  return Object.fromEntries(
    issues.map((issue) => [
      issue.id,
      {
        note: issue.resolutionNote ?? '',
        hours: issue.hoursSpent == null ? '' : String(issue.hoursSpent),
        followed: issue.followedKnownFix ?? true,
      },
    ]),
  );
}

/** Blank is no hours; otherwise a number in steps of 0.25 from 0.25 to 200, or `invalid`. */
export function parseHours(text: string): number | null | 'invalid' {
  const trimmed = text.trim().replace(',', '.');
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return 'invalid';
  const value = Number(trimmed);
  if (value < HOURS_MIN || value > HOURS_MAX || !Number.isInteger(value * 4)) return 'invalid';
  return value;
}

export function validateDrafts(
  issues: TicketIssue[],
  drafts: Record<string, ResolutionDraft>,
): DraftErrors {
  const errors: DraftErrors = {};
  for (const issue of issues) {
    const draft = drafts[issue.id] ?? { note: '', hours: '', followed: true };
    const note = draft.note.trim();
    const entry: { note?: string; hours?: string } = {};
    if (note.length > NOTE_MAX) entry.note = `Keep it to ${NOTE_MAX} characters.`;
    else if (!issue.knowledgeEntry && note.length < NOTE_MIN) {
      entry.note = `Add what fixed it (at least ${NOTE_MIN} characters).`;
    }
    if (parseHours(draft.hours) === 'invalid') {
      entry.hours = 'Hours go in steps of 0.25, from 0.25 to 200.';
    }
    if (entry.note || entry.hours) errors[issue.id] = entry;
  }
  return errors;
}

/** The `resolutions[]` of the move to For verification: one per issue. */
export function buildResolutions(
  issues: TicketIssue[],
  drafts: Record<string, ResolutionDraft>,
) {
  return issues.map((issue) => {
    const draft = drafts[issue.id] ?? { note: '', hours: '', followed: true };
    const note = draft.note.trim();
    const hours = parseHours(draft.hours);
    return {
      issueId: issue.id,
      ...(note ? { resolutionNote: note } : {}),
      ...(typeof hours === 'number' ? { hoursSpent: hours } : {}),
      ...(issue.knowledgeEntry ? { followedKnownFix: draft.followed } : {}),
    };
  });
}

/** The server names issues by their first 57 characters (ticket-knowledge.ts `short`). */
function shortDescription(text: string): string {
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/**
 * A 400 from the server, placed under the issues it names (its message lists their
 * descriptions); `null` when it names none, so the sheet shows it at the top.
 */
export function serverErrorsByIssue(message: string, issues: TicketIssue[]): DraftErrors | null {
  const named = issues.filter((issue) => message.includes(shortDescription(issue.description)));
  if (named.length === 0) return null;
  return Object.fromEntries(named.map((issue) => [issue.id, { note: message }]));
}

/** AC-10: steps tick only while the ticket is In progress, online, and not opened from History. */
export function canTickSteps(status: string, offline: boolean, readOnly: boolean): boolean {
  return status === 'IN_PROGRESS' && !offline && !readOnly;
}

/** The ticket with one step's tick set, for showing it at once and rolling it back. */
export function withStep<T extends { issues: TicketIssue[] }>(
  ticket: T,
  issueId: string,
  stepId: string,
  checkedAt: string | null,
): T {
  return {
    ...ticket,
    issues: ticket.issues.map((issue) =>
      issue.id !== issueId
        ? issue
        : {
            ...issue,
            steps: issue.steps.map((step) => (step.id === stepId ? { ...step, checkedAt } : step)),
          },
    ),
  };
}

/** spec 0018's `blockedBy` codes in words. */
export function blockedReason(code: string | null): string | null {
  if (code === 'beforePhoto') return 'Add a Before photo first.';
  if (code === 'afterPhoto') return 'Add an After photo first.';
  return code;
}
