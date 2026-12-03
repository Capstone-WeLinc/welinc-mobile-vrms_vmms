import { refusedTitle } from '../logic/refused';

const ticket = { issues: [{ id: 'i1', steps: [{ id: 's1', position: 1, text: 'Bleed the brakes', checkedAt: null }] }] } as never;

it('names a Not applied change in the mechanic’s words', () => {
  const title = (kind: string, payload: unknown) => refusedTitle({ kind, payload: JSON.stringify(payload) } as never, ticket);
  expect(title('ticket.step', { issueId: 'i1', stepId: 's1', checked: true })).toBe('Step ticked: Bleed the brakes');
  expect(title('ticket.step', { issueId: 'i1', stepId: 'gone', checked: false })).toBe('Step unticked');
  expect(title('ticket.photo', { group: 'AFTER' })).toBe('After photo');
  expect(title('ticket.status', { status: 'FOR_VERIFICATION' })).toBe('Send for verification');
});
