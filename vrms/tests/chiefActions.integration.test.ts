import { automaticDueLine, calendarWeeks, canAddMechanics, chiefActions, toggleAddOnly, dayOffset, dayPickable, dayText, dueAtOf, dueBody, dueDateError, isoWithOffset, lateBarActions, quickDuePicks, stepDay, stepTime, teamBody, teamChange, teamChoices, teamSaveLabel, teamSavedText, timeText } from '../logic/chiefActions';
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

  it('adds them to the … menu', () => {
    expect(menuItems(ticket(), 0, CHIEF)).toEqual(['reassign', 'moveDue']);
  });
});

describe("who's on this job", () => {
  const row = (mechanicId: string, extra: Partial<RosterRow> = {}): RosterRow => ({ mechanicId, name: mechanicId, isActive: true, assignable: true, total: 1, occupied: false, ...extra });

  it('lists those on it first (even unassignable now), then free people, then the lightest load', () => {
    const rows = [row('busy', { occupied: true, total: 0 }), row('heavy', { total: 3 }), row('gone', { isActive: false }), row('no', { assignable: false }), row('kept', { assignable: false }), row('light', { total: 0 })];
    expect(teamChoices(rows, new Set(['kept'])).map((one) => one.mechanicId)).toEqual(['kept', 'light', 'heavy', 'busy']);
  });

  it('sends the whole list, those kept first in their order', () => {
    expect(teamBody(['p', 'q'], new Set(['a', 'q']), 'u')).toEqual({ mechanics: [{ id: 'q' }, { id: 'a' }], lastUpdatedAt: 'u' });
  });

  it('names the change on Save', () => {
    const current = [{ id: 'p', name: 'Pedro Santos' }];
    const names = new Map([['a', 'Ana Cruz'], ['b', 'Ben Lim'], ['c', 'Carl Uy']]);
    const label = (ids: string[]) => teamSaveLabel(teamChange(current, new Set(ids), names));
    expect(label(['p'])).toBeNull();
    expect(label(['p', 'a'])).toBe('Add Ana');
    expect(label(['p', 'a', 'b'])).toBe('Add Ana and Ben');
    expect(label(['p', 'a', 'b', 'c'])).toBe('Add 3 people');
    expect(label(['a'])).toBe('Replace Pedro with Ana');
    expect(label(['a', 'b'])).toBe('Add 2, remove 1');
    expect(teamSaveLabel(teamChange([...current, { id: 'q', name: 'Quin Reyes' }], new Set(['q']), names))).toBe('Remove Pedro');
  });

  it('says it after the save', () => {
    expect(teamSavedText('KAB 123', { added: ['Ana Cruz'], removed: ['Pedro'] })).toBe('Ana is on KAB 123 now');
    expect(teamSavedText('KAB 123', { added: [], removed: ['Pedro'] })).toBe('KAB 123’s team changed');
  });
});

describe('move due date', () => {
  it('hides quick picks already past (Today 17:00 after five)', () => {
    expect(quickDuePicks(NOW).map((one) => one.id)).toEqual(['today', 'tomorrow', 'two', 'week']);
    expect(quickDuePicks(new Date(2026, 11, 4, 17, 5)).map((one) => one.id)).toEqual(['tomorrow', 'two', 'week']);
  });

  it('steps days from today to 90 out and times by half hours within the day', () => {
    expect(stepDay({ offset: 0, minutes: 600 }, -1)).toEqual({ offset: 0, minutes: 600 });
    expect(stepDay({ offset: 90, minutes: 600 }, 1).offset).toBe(90);
    expect(stepTime({ offset: 1, minutes: 0 }, -1).minutes).toBe(0);
    expect(stepTime({ offset: 1, minutes: 1410 }, 1).minutes).toBe(1410);
    expect(stepTime({ offset: 1, minutes: 1020 }, 1).minutes).toBe(1050);
    expect([dayText(0, NOW), dayText(1, NOW), timeText(1050)]).toEqual(['Today', 'Tomorrow', '17:30']);
  });

  it('builds the local moment and sends it with the phone’s offset', () => {
    const at = dueAtOf({ offset: 1, minutes: 17 * 60 }, NOW);
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([5, 17, 0]);
    expect(isoWithOffset(at)).toMatch(/^2026-12-05T17:00:00[+-]\d{2}:\d{2}$/);
    expect(new Date(isoWithOffset(at)).getTime()).toBe(at.getTime());
    expect(dueBody(at, '  Waiting for parts ', 'u')).toEqual({ dueAt: isoWithOffset(at), reason: 'Waiting for parts', lastUpdatedAt: 'u' });
  });

  it('takes a time after now and at most 90 days out, as the server does', () => {
    expect(dueDateError(new Date(2026, 11, 4, 14, 0), NOW)).toBe('Pick a time after now');
    expect(dueDateError(new Date(2027, 3, 1), NOW)).toMatch(/90 days/);
    expect(dueDateError(dueAtOf({ offset: 1, minutes: 600 }, NOW), NOW)).toBeNull();
  });
});

describe('due date calendar (R10)', () => {
  it('lays a month out Sunday first, padded to whole weeks', () => {
    const weeks = calendarWeeks(2026, 11); // December 2026 starts on a Tuesday
    expect(weeks[0]).toEqual([null, null, 1, 2, 3, 4, 5]);
    expect(weeks.at(-1)).toEqual([27, 28, 29, 30, 31, null, null]);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });

  it('counts days from today across months and years, and allows today to 90 days', () => {
    const now = new Date(2026, 11, 4, 15, 0);
    expect(dayOffset(2026, 11, 4, now)).toBe(0);
    expect(dayOffset(2026, 11, 3, now)).toBe(-1);
    expect(dayOffset(2027, 0, 1, now)).toBe(28);
    expect(dayPickable(0)).toBe(true);
    expect(dayPickable(-1)).toBe(false);
    expect(dayPickable(90)).toBe(true);
    expect(dayPickable(91)).toBe(false);
  });
});

describe('Move due date matches the web (QA)', () => {
  it("follows the ticket's own can.editDueDate (garage scoped) over the key", () => {
    expect(chiefActions(ticket({ can: { assign: true, editDueDate: false } as unknown as TicketDetail['can'] }), CHIEF).moveDue).toBe(false);
    expect(chiefActions(ticket({ can: { assign: false, editDueDate: true } as unknown as TicketDetail['can'] }), perms([])).moveDue).toBe(true);
    // A held ticket's date follows the hold
    expect(chiefActions(ticket({ status: 'ON_HOLD', can: { editDueDate: true } as unknown as TicketDetail['can'] }), CHIEF).moveDue).toBe(false);
  });

  it("says where the automatic date comes from, as the web's preview", () => {
    expect(automaticDueLine({ source: 'PRIORITY', priorityHours: 24, issueHours: 0, escalated: false })).toBe('From its priority: 24 h.');
    expect(automaticDueLine({ source: 'ISSUE_TYPE', priorityHours: 24, issueHours: 6.5, escalated: false })).toBe('From its issues: 6.5 h of work.');
    expect(automaticDueLine({ source: 'ISSUE_TYPE', priorityHours: 8, issueHours: 6.5, escalated: true })).toBe('Its usual time has passed, so it is due 8 h from now.');
  });
});

describe("F7: a chief adds people to a ticket being checked or at a shop", () => {
  const perms = { keys: ["ticket.assign"], version: 1, modules: {}, inRoster: true };
  test("add only on For verification, Outsourced and Pending approval; never on closed or the reassign statuses", () => {
    expect(["FOR_VERIFICATION", "OUTSOURCED", "PENDING_APPROVAL"].map((status) => canAddMechanics({ status }, perms))).toEqual([true, true, true]);
    expect(["CLOSED", "CANCELLED", "IN_PROGRESS", "OPEN"].map((status) => canAddMechanics({ status }, perms))).toEqual([false, false, false, false]);
    expect(canAddMechanics({ status: "OUTSOURCED" }, { ...perms, keys: [] })).toBe(false);
    expect(canAddMechanics({ status: "OUTSOURCED", can: { assign: false } as never }, perms)).toBe(false);
  });
  test("REASSIGNABLE stays as it was: Reassign is still off on those statuses", () => {
    expect(chiefActions({ status: "FOR_VERIFICATION" }, perms).reassign).toBe(false);
  });
  test("a tap on someone on the job changes nothing; anyone else toggles, and the body keeps everyone on it", () => {
    const current = ["ana"];
    let picked: ReadonlySet<string> = new Set(current);
    picked = toggleAddOnly(picked, current, "ana");
    expect([...picked]).toEqual(["ana"]);
    picked = toggleAddOnly(picked, current, "juan");
    expect(teamBody(current, picked, "v1")).toEqual({ mechanics: [{ id: "ana" }, { id: "juan" }], lastUpdatedAt: "v1" });
    picked = toggleAddOnly(picked, current, "juan");
    expect([...picked]).toEqual(["ana"]);
  });
  test("the menu offers Add a mechanic there, Who's on this job elsewhere", () => {
    expect(menuItems({ status: "OUTSOURCED", canRequestTransfer: false } as never, 0, perms)).toContain("addMechanics");
    expect(menuItems({ status: "IN_PROGRESS", canRequestTransfer: false } as never, 0, perms)).not.toContain("addMechanics");
  });
});
