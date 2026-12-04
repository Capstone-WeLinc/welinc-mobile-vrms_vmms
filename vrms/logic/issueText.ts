import type { TicketIssue, TicketView } from '../types';

// D5 K1: the server stores an issue as "[Electrical] Wiring check" and joins a ticket's issues with
// ", ". The phone shows the text without the brackets and the category once, as a small caption.
// Strip only where text is shown: server messages are matched against the stored text.

/** Every "[System] " at the start or after ", " off: the web's `stripSystems` rule. */
export function issueText(text: string): string {
  return text.replace(/(^|,\s*)\[[^\]]*\]\s*/g, '$1');
}

/** The issue's category, else the one in its stored prefix. */
export function issueCategory(issue: Pick<TicketIssue, 'categoryName' | 'description'>): string | null {
  return issue.categoryName || /^\[([^\]]+)\]/.exec(issue.description)?.[1] || null;
}

/** A ticket row: its first issue, and "Brakes · +1 more" under it. */
export function issueLines(ticket: Pick<TicketView, 'issueDescription' | 'issues'>): { title: string; caption: string | null } {
  const [first, ...rest] = ticket.issues ?? [];
  if (!first) return { title: issueText(ticket.issueDescription ?? ''), caption: null };
  const caption = [issueCategory(first), rest.length > 0 ? `+${rest.length} more` : null].filter(Boolean).join(' · ');
  return { title: issueText(first.description), caption: caption || null };
}
