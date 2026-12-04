import { approvedText, closeFieldOf, decisionFailure, declinedText, pickOptional, replacementChoices, withoutDecided, workloadText, type RosterRow } from '../logic/decisions';
import { decidedTransfer, onTransferDecided, onVrmsDataCleared, transferDecided, vrmsDataCleared } from '../events';
import { nextPermissions } from '../logic/permissions';
import type { TicketDetail } from '../types';

const row = (mechanicId: string, extra: Partial<RosterRow> = {}): RosterRow => ({
  mechanicId,
  name: mechanicId,
  isActive: true,
  assignable: true,
  total: 1,
  occupied: false,
  ...extra,
});

const person = (id: string) => ({ id, name: id });
const request = (requester: string, suggested: string | null = null) =>
  ({ transferRequest: { requester: person(requester), suggestedMechanic: suggested ? person(suggested) : null } }) as unknown as Pick<TicketDetail, 'transferRequest'>;

describe('replacementChoices', () => {
  it('leaves out the requester, inactive and unassignable people', () => {
    const rows = [row('req'), row('off', { isActive: false }), row('no', { assignable: false }), row('ok')];
    expect(replacementChoices(rows, request('req')).map((r) => r.mechanicId)).toEqual(['ok']);
  });

  it('puts the suggested person first, then free before busy, then fewer jobs', () => {
    const rows = [row('busy', { occupied: true, total: 0 }), row('two', { total: 2 }), row('one', { total: 1 }), row('pick', { occupied: true, total: 5 })];
    expect(replacementChoices(rows, request('req', 'pick')).map((r) => r.mechanicId)).toEqual(['pick', 'one', 'two', 'busy']);
  });
});

describe('pickOptional', () => {
  it('is optional only when someone besides the requester stays', () => {
    expect(pickOptional({ ...request('req'), mechanics: [person('req')] })).toBe(false);
    expect(pickOptional({ ...request('req'), mechanics: [person('req'), person('b')] })).toBe(true);
  });
});

describe('workloadText', () => {
  it('says the jobs and whether they are free', () => {
    expect(workloadText({ total: 0, occupied: false })).toBe('No open jobs · Free now');
    expect(workloadText({ total: 1, occupied: true })).toBe('1 open job · On a job');
    expect(workloadText({ total: 3, occupied: false })).toBe('3 open jobs · Free now');
  });
});

describe('decisionFailure', () => {
  it('maps the decision codes', () => {
    expect(decisionFailure(null, null, null)).toEqual({ kind: 'show', message: 'Decisions need a connection' });
    expect(decisionFailure(409, 'TRANSFER_DECIDED', 'x')).toEqual({ kind: 'refresh', message: 'Someone already decided this' });
    expect(decisionFailure(403, 'OWN_TRANSFER', 'x').kind).toBe('show');
    expect(decisionFailure(409, 'STALE', 'x').kind).toBe('refresh');
    expect(decisionFailure(400, 'COSTS_REQUIRED', 'Costs are needed')).toEqual({ kind: 'show', message: 'Costs are needed' });
  });

  it('puts the odometer error under its field', () => {
    expect(closeFieldOf('CLOSING_ODOMETER_BELOW_OPENING')).toBe('closingOdometer');
    expect(closeFieldOf('COSTS_REQUIRED')).toBeNull();
  });
});

describe('nextPermissions (AC-4)', () => {
  const keys = (version: number, list: string[]) => ({ keys: list, version, modules: [], inRoster: true }) as never;
  it('keeps the same object while the version is the same', () => {
    const current = keys(3, ['ticket.view']);
    expect(nextPermissions(current, keys(3, ['ticket.view']))).toBe(current);
  });
  it('takes the new copy when the version changes or nothing is held', () => {
    const fetched = keys(4, ['ticket.view', 'ticket.verify']);
    expect(nextPermissions(keys(3, []), fetched)).toBe(fetched);
    expect(nextPermissions(null, fetched)).toBe(fetched);
  });
});

describe('transfer outcomes (AC-29, decided on the ticket or To check)', () => {
  it('says who took it, or who came off it', () => {
    expect(approvedText('KAB 123', 'Pedro Santos', 'Ana Cruz')).toBe('KAB 123 handed to Ana Cruz');
    expect(approvedText('KAB 123', 'Pedro Santos', null)).toBe('Pedro is off KAB 123');
    expect(declinedText('Pedro Santos')).toBe('Kept with Pedro. They see your reason.');
    expect(declinedText(null)).toBe('Kept with the mechanic. They see your reason.');
  });

  it('tells every listener and remembers the outcome by request', () => {
    const heard: string[] = [];
    const stop = onTransferDecided((outcome) => heard.push(outcome.requestId));
    transferDecided({ requestId: 'r1', ticketId: 't1', kind: 'declined', text: 'Kept with Pedro.' });
    stop();
    transferDecided({ requestId: 'r2', ticketId: 't2', kind: 'approved', text: 'x' });
    expect(heard).toEqual(['r1']);
    expect(decidedTransfer('r1')?.kind).toBe('declined');
    expect(decidedTransfer('nope')).toBeNull();
  });
});

describe('vrmsDataCleared (sign out, or someone else signs in)', () => {
  it('forgets the last person’s decided transfers and tells in-memory copies to start over', () => {
    transferDecided({ requestId: 'r9', ticketId: 't9', kind: 'approved', text: 'x' });
    const heard = jest.fn();
    const stop = onVrmsDataCleared(heard);
    vrmsDataCleared();
    stop();
    expect(decidedTransfer('r9')).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('build 5, R8: a decided transfer leaves the queue', () => {
  const item = (id: string) => ({ id }) as never;
  it('drops the decided request and counts one fewer waiting', () => {
    const queue = { items: [item('r1'), item('r2')], waitingCount: 2 };
    expect(withoutDecided(queue, (id) => id === 'r1')).toEqual({ items: [item('r2')], waitingCount: 1 });
  });
  it('keeps the same object when nothing was decided, and never counts below zero', () => {
    const queue = { items: [item('r1')], waitingCount: 0 };
    expect(withoutDecided(queue, () => false)).toBe(queue);
    expect(withoutDecided(queue, () => true).waitingCount).toBe(0);
  });
});
