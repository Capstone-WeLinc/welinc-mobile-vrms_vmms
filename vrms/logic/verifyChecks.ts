import type { VerifyChecks, VerifyFlag, VerifyIssueChecks } from '../types';
import { formatHoursDuration } from './timeLog';

// Spec 0039, AC-25: the one place a verify flag becomes words on the chief's review panel.
// Unknown flags from a newer server are ignored cleanly.

export function flagLabel(flag: VerifyFlag, issue?: VerifyIssueChecks): string | null {
  switch (flag) {
    case 'STEPS_NOT_TICKED':
      return issue ? `${issue.stepsUnticked} of ${issue.stepsTotal} steps not ticked` : 'Steps not ticked';
    case 'NO_FIX_NOTE':
      return 'No fix note';
    case 'NO_AFTER_PHOTO':
      return 'No After photo';
    case 'OVER_USUAL':
      return 'Over usual time';
    case 'UNDER_USUAL':
      return 'Under usual time';
    case 'TYPED_MORE':
      return 'Typed more than logged';
    case 'TYPED_LESS':
      return 'Typed less than logged';
    case 'NO_TIME_LOGGED':
      return 'No time logged';
    default:
      return null;
  }
}

/** "3 things to look at", "1 thing to look at", "Nothing to look at". */
export function checksHeading(count: number): { count: string | null; text: string } {
  if (count <= 0) return { count: null, text: 'Nothing to look at' };
  return { count: String(count), text: count === 1 ? 'thing to look at' : 'things to look at' };
}

/** The checks of one issue, or null when the server sent none for it. */
export function checksFor(checks: VerifyChecks | undefined, issueId: string): VerifyIssueChecks | null {
  return checks?.issues.find((i) => i.issueId === issueId) ?? null;
}

/**
 * AC-25: "Logged 4 h 15 m, usual 2 h 30 m, typed 4 h 15 m".
 * Labelled values separated by commas, never middle dots. Usual is omitted when absent or 0,
 * typed is omitted when no hours were entered.
 */
export function verifyHoursLine(
  issue: Pick<VerifyIssueChecks, 'loggedHours' | 'usualHours' | 'enteredHours'>,
): string | null {
  const parts: string[] = [];
  if (issue.loggedHours != null) parts.push(`logged ${formatHoursDuration(issue.loggedHours)}`);
  if (issue.usualHours != null && issue.usualHours > 0) parts.push(`usual ${formatHoursDuration(issue.usualHours)}`);
  if (issue.enteredHours != null) parts.push(`typed ${formatHoursDuration(issue.enteredHours)}`);
  if (parts.length === 0) return null;
  const first = parts[0]!;
  parts[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return parts.join(', ');
}

/**
 * AC-25: the usual-time bar's fill share (0 to 1), where the full bar is twice the usual time
 * and the tick sits at 0.5 (the usual time). Null when there is no usual time.
 */
export function usualTimeBarShare(loggedHours: number | null, usualHours: number | null): number | null {
  if (usualHours == null || usualHours <= 0 || loggedHours == null) return null;
  return Math.min(1, Math.max(0, loggedHours / (2 * usualHours)));
}
