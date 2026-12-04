import { issueText } from './issueText';
import type { IssueMark, TicketIssue } from '../types';

// VRMS spec 0035 child 0002, board D2 V2b: the chief checks each issue (Looks good or Not fixed)
// on the quick review. Verify and close turns on once every issue looks good; a Not fixed issue
// makes Return the main button and goes into the return note.

export type Marks = Record<string, IssueMark>;

/** The marks the chief sees: this phone's newer ones over the server's (AC-42 `review`). */
export function effectiveMarks(issues: Pick<TicketIssue, 'id' | 'review'>[], local: Partial<Record<string, IssueMark | null>>): Marks {
  const marks: Marks = {};
  for (const issue of issues) {
    const mark = issue.id in local ? local[issue.id] : (issue.review?.mark ?? null);
    if (mark) marks[issue.id] = mark;
  }
  return marks;
}

export type ReviewCount = { good: number; bad: number; left: number; total: number };

export function reviewCount(issues: Pick<TicketIssue, 'id'>[], marks: Marks): ReviewCount {
  const good = issues.filter((issue) => marks[issue.id] === 'GOOD').length;
  const bad = issues.filter((issue) => marks[issue.id] === 'NOT_FIXED').length;
  return { good, bad, left: issues.length - good - bad, total: issues.length };
}

/** The Issues heading's right side: "1 not fixed", "1 of 2 checked" or "All checked". */
export function reviewProgress(count: ReviewCount): { text: string; tone: 'bad' | 'muted' | 'ok' } {
  if (count.bad) return { text: `${count.bad} not fixed`, tone: 'bad' };
  if (count.left) return { text: `${count.good} of ${count.total} checked`, tone: 'muted' };
  return { text: 'All checked', tone: 'ok' };
}

/** The bottom bar: Return is the main button once something is not fixed; Verify needs every issue good. */
export function reviewBar(count: ReviewCount): { returnMain: boolean; canClose: boolean; closeLabel: string } {
  if (count.bad) return { returnMain: true, canClose: false, closeLabel: 'Verify and close' };
  if (count.left) return { returnMain: false, canClose: false, closeLabel: `Check ${count.left} more to close` };
  return { returnMain: false, canClose: true, closeLabel: 'Verify and close' };
}

/** The start of the return note: the issues marked Not fixed, one per line. */
export function returnNoteFrom(issues: Pick<TicketIssue, 'id' | 'description'>[], marks: Marks): string {
  const bad = issues.filter((issue) => marks[issue.id] === 'NOT_FIXED').map((issue) => `Not fixed: ${issueText(issue.description).trim()}`);
  return bad.length ? `${bad.join('\n')}\n` : '';
}

/** Hours against the known fix's typical hours: over shows "typical 1.5" in amber. */
export function hoursAgainstTypical(hours: number | null, typical: number | null): { over: boolean } {
  return { over: hours !== null && typical !== null && hours > typical };
}
