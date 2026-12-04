import { chiefActions, dueAtFrom, dueBody, dueDateError, dueDays, isoWithOffset, lateBarActions, openTimes, reassignBody, reassignChoices } from '../logic/chiefActions';
import type { RosterRow } from '../logic/decisions';
import { menuItems } from '../logic/ticketRules';
import type { TicketDetail, VrmsPermissions } from '../types';

// The chief's Reassign and Move due date on a late ticket (welinc-backend-vrms PUT
// /vrms/repairs/:id/assignments and PUT /vrms/repairs/:id/due-date).

const perms = (keys: string[]): VrmsPermissions => ({ keys, version: 1, modules: {}, inRoster: false });
const CHIEF = perms(['ticket.assign', 'ticket.due_date.edit', 'ticket.verify', 'ticket.view_all']);
const NOW = new Date(2026, 11, 4, 14, 30);
const ticket = (extra: Partial<TicketDetail> = {}) =>
  ({ status: 'IN_PROGRESS', can: { assign: true }, dueAt: new Date(2026, 11, 2, 17).toISOString(), dueSoonAt: null, canRequestTransfer: false, ...extra }) as TicketDetail;

describe('chiefActions', () => {
  it('lets a chief reassign a job still in the garage and move any open date', () => {
    expect(chiefActions(ticket(), CHIEF)).toEqual({ reassign: true, moveDue: true });
    expect(chiefActions(ticket({ status: 'OUTSOURCED' }), CHIEF)).toEqual({ reassign: false, moveDue: true });
    expect(chiefActions(ticket({ status: 'CLOSED' }), CHIEF)).toEqual({ reassign: false, moveDue: false });
  });

  it('gives a mechanic neither', () => {
    expect(chiefActions(ticket({ can: { assign: false } as TicketDetail['can'] }), perms(['ticket.work']))).toEqual({ reassign: false, moveDue: false });
  });

  it('puts them in the bar only when the ticket is late', () => {
    expect(lateBarActions(ticket(), CHIEF, NOW)).toEqual({ reassign: true, moveDue: true });
    expect(lateBarActions(ticket({ dueAt: new Date(2026, 11, 6, 17).toISOString() }), CHIEF, NOW)).toBeNull();
    expect(lateBarActions(ticket({ can: { assign: false } as TicketDetail['can'] }), perms([]), NOW)).toBeNull();
  });

  it('adds them to the … menu before Full history', () => {
    expect(menuItems(ticket(), 0, CHIEF)).toEqual(['reassign', 'moveDue', 'history']);
  });
});

describe('reassign', () => {
  const row = (mechanicId: string, extra: Partial<RosterRow> = {}): RosterRow => ({ mechanicId, name: mechanicId, isActive: true, assignable: true, total: 1, occupied: false, ...extra });

  it('lists active, assignable people, free first, then the lightest load', () => {
    const rows = [row('busy', { occupied: true, total: 0 }), row('heavy', { total: 3 }), row('gone', { isActive: false }), row('no', { assignable: false }), row('light', { total: 0 })];
    expect(reassignChoices(rows).map((one) => one.mechanicId)).toEqual(['light', 'heavy', 'busy']);
  });

  it('sends the one person picked as the whole list', () => {
    expect(reassignBody('m1', 'u')).toEqual({ mechanics: [{ id: 'm1' }], lastUpdatedAt: 'u' });
  });
});

describe('move due date', () => {
  it('offers today to a week out', () => {
    const days = dueDays(NOW);
    expect(days).toHaveLength(8);
    expect(days.map((day) => day.name).slice(0, 2)).toEqual(['Today', 'Tomorrow']);
    expect(days[7]!.name).toBe('In a week');
  });

  it('drops today’s times that have passed', () => {
    expect(openTimes(0, NOW)).toEqual(['15:00', '17:00']);
    expect(openTimes(1, NOW)).toHaveLength(5);
  });

  it('builds the local moment and sends it with the phone’s offset', () => {
    const at = dueAtFrom(1, '17:00', NOW);
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([5, 17, 0]);
    expect(isoWithOffset(at)).toMatch(/^2026-12-05T17:00:00[+-]\d{2}:\d{2}$/);
    expect(new Date(isoWithOffset(at)).getTime()).toBe(at.getTime());
    expect(dueBody(at, '  Waiting for parts ', 'u')).toEqual({ dueAt: isoWithOffset(at), reason: 'Waiting for parts', lastUpdatedAt: 'u' });
  });

  it('takes a time after now and at most 90 days out, as the server does', () => {
    expect(dueDateError(new Date(2026, 11, 4, 14, 0), NOW)).toBe('Pick a time after now');
    expect(dueDateError(new Date(2027, 3, 1), NOW)).toMatch(/90 days/);
    expect(dueDateError(dueAtFrom(1, '17:00', NOW), NOW)).toBeNull();
  });
});
