import { STALE_STEPS_REASON, type ChecklistPayload, type MovePayload, type OutboxRow, type PhotoPayload, type StepPayload } from '../sync/replayRules';
import type { TicketView } from '../types';

const MOVES: Record<string, string> = { IN_PROGRESS: 'Start work', FOR_VERIFICATION: 'Send for verification' };
const TITLES: Record<string, string> = {
  'ticket.checklist': 'Step changes',
  'photo.move': 'Photo moved',
  'photo.remove': 'Photo removed',
  'transfer.request': 'Transfer request',
  'transfer.withdraw': 'Transfer request withdrawn',
  'knowledge.suggestion': 'Guide suggestion',
  'knowledge.flag': 'Guide flag',
  'knowledge.not_followed': 'Why you didn’t follow the guide',
  'time.start': 'Clock started',
  'time.pause': 'Clock paused',
  // Spec 0049
  'hold.start': 'Put on hold',
  'hold.resume': 'Resume',
  'hold.date': 'Hold date changed',
};

/** What a Not applied change was, in the mechanic's words: "Step ticked: Bleed the brake lines". */
export function refusedTitle(row: Pick<OutboxRow, 'kind' | 'payload'>, ticket: Pick<TicketView, 'issues'>): string {
  if (row.kind === 'ticket.step') {
    const step = JSON.parse(row.payload) as StepPayload;
    const text = ticket.issues.flatMap((issue) => issue.steps).find((one) => one.id === step.stepId)?.text;
    return `${step.checked ? 'Step ticked' : 'Step unticked'}${text ? `: ${text}` : ''}`;
  }
  if (row.kind === 'ticket.photo') return (JSON.parse(row.payload) as PhotoPayload).group === 'BEFORE' ? 'Before photo' : 'After photo';
  if (row.kind === 'ticket.status') return MOVES[(JSON.parse(row.payload) as MovePayload).status] ?? 'Status change';
  if ((row.kind === 'time.start' || row.kind === 'time.pause') && (JSON.parse(row.payload) as { trimmed?: boolean }).trimmed) {
    return 'Clock trimmed';
  }
  return TITLES[row.kind] ?? 'Change';
}

/** The issue a queued or refused step edit belongs to (AC-22). */
function editedIssue(row: Pick<OutboxRow, 'kind' | 'payload'>): string | null {
  return row.kind === 'ticket.checklist' ? (JSON.parse(row.payload) as ChecklistPayload).issueId : null;
}

/** AC-22: this issue's step edits that are still on the phone, oldest first. */
export function waitingStepEdits<T extends Pick<OutboxRow, 'kind' | 'payload'>>(rows: T[], issueId: string): T[] {
  return rows.filter((row) => editedIssue(row) === issueId);
}

/** AC-22: this issue's step edits refused because someone changed the steps first. */
export function staleStepEdits<T extends Pick<OutboxRow, 'kind' | 'payload' | 'last_error'>>(rows: T[], issueId: string): T[] {
  return rows.filter((row) => editedIssue(row) === issueId && Boolean(row.last_error?.includes(STALE_STEPS_REASON)));
}
