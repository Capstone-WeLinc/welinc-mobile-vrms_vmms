import { refusedTitle, staleStepEdits, waitingStepEdits } from '../logic/refused';

const ticket = { issues: [{ id: 'i1', steps: [{ id: 's1', position: 1, text: 'Bleed the brakes', checkedAt: null }] }] } as never;

it('names a Not applied change in the mechanic’s words', () => {
  const title = (kind: string, payload: unknown) => refusedTitle({ kind, payload: JSON.stringify(payload) } as never, ticket);
  expect(title('ticket.step', { issueId: 'i1', stepId: 's1', checked: true })).toBe('Step ticked: Bleed the brakes');
  expect(title('ticket.step', { issueId: 'i1', stepId: 'gone', checked: false })).toBe('Step unticked');
  expect(title('ticket.photo', { group: 'AFTER' })).toBe('After photo');
  expect(title('ticket.status', { status: 'FOR_VERIFICATION' })).toBe('Send for verification');
});

it('finds an issue’s step edits that wait, and those that lost to someone else’s', () => {
  const edit = (issueId: string, last_error: string | null) => ({ kind: 'ticket.checklist', payload: JSON.stringify({ issueId, checklistVersion: 1, steps: [] }), last_error }) as never;
  const stale = edit('i1', 'Not applied: Someone changed these steps');
  expect(staleStepEdits([stale, edit('i2', 'Someone changed these steps'), edit('i1', 'This ticket is finished')], 'i1')).toEqual([stale]);
  expect(waitingStepEdits([edit('i2', null)], 'i1')).toEqual([]);
  expect(waitingStepEdits([edit('i2', null)], 'i2')).toHaveLength(1);
});
