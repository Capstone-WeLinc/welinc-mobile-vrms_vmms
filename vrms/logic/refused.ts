import type { OutboxRow, PhotoPayload, StepPayload, MovePayload } from '../sync/replayRules';
import type { TicketView } from '../types';

const MOVES: Record<string, string> = { IN_PROGRESS: 'Start work', FOR_VERIFICATION: 'Send for verification' };
const TITLES: Record<string, string> = {
  'ticket.checklist': 'Step changes',
  'photo.move': 'Photo moved',
  'photo.remove': 'Photo removed',
  'transfer.request': 'Transfer request',
  'transfer.withdraw': 'Transfer request withdrawn',
  'knowledge.suggestion': 'Known fix suggestion',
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
  return TITLES[row.kind] ?? 'Change';
}
