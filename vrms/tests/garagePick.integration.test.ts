import { teamBadge, teamChoices } from '../logic/chiefActions';
import { fromLabel, garageChoices, garageFirst, mechanicWithOrigin, otherGarageOf, resolvePick, rosterInGarage, ticketsInGarage } from '../logic/garagePick';

const pulilan = { id: 'g1', name: 'Pulilan' };
const marikina = { id: 'g2', name: 'Marikina' };

describe('garage picker choices', () => {
  it('has no picker with one garage, none, or an older server', () => {
    expect(garageChoices({ garages: { all: false, items: [pulilan] } })).toBeNull();
    expect(garageChoices({ garages: { all: false, items: [] } })).toBeNull();
    expect(garageChoices({})).toBeNull();
    expect(garageChoices(null)).toBeNull();
  });
  it('names the default for an admin and for a limited person', () => {
    expect(garageChoices({ garages: { all: true, items: [pulilan, marikina] } })?.map((c) => c.label)).toEqual(['All garages', 'Pulilan', 'Marikina']);
    expect(garageChoices({ garages: { all: false, items: [pulilan, marikina] } })?.[0]?.label).toBe('All my garages');
  });
  it('falls back to all when the remembered garage is gone', () => {
    const choices = garageChoices({ garages: { all: false, items: [pulilan, marikina] } });
    expect(resolvePick('g2', choices)).toBe('g2');
    expect(resolvePick('gone', choices)).toBeNull();
    expect(resolvePick('g2', null)).toBeNull();
  });
});

describe('from label and order', () => {
  it('labels only a mechanic from another garage, by id or by name', () => {
    expect(fromLabel(pulilan, { id: 'g2' })).toBe('from Pulilan');
    expect(fromLabel(pulilan, { id: 'g1' })).toBeNull();
    expect(fromLabel(pulilan, { name: 'pulilan' })).toBeNull();
    expect(fromLabel(null, { id: 'g2' })).toBeNull();
    expect(fromLabel(undefined, { id: 'g2' })).toBeNull();
    expect(mechanicWithOrigin({ name: 'Juan dela Cruz', homeGarage: pulilan }, { id: 'g2' })).toBe('Juan dela Cruz, from Pulilan');
    expect(mechanicWithOrigin({ name: 'Ana' }, { id: 'g2' })).toBe('Ana');
  });
  it('puts the ticket garage first and keeps the rest of the order', () => {
    const rows = [{ n: 'a', garage: marikina }, { n: 'b', garage: pulilan }, { n: 'c', garage: null }, { n: 'd', garage: pulilan }];
    expect(garageFirst(rows, { id: 'g1' }).map((r) => r.n)).toEqual(['b', 'd', 'a', 'c']);
  });
  it('teamChoices applies the garage order after the existing one', () => {
    const row = (id: string, garage: typeof pulilan | null) => ({ mechanicId: id, name: id, garage, isActive: true, assignable: true, total: 0, occupied: false });
    expect(teamChoices([row('a', marikina), row('b', pulilan)], new Set(), { id: 'g1' }).map((r) => r.mechanicId)).toEqual(['b', 'a']);
  });
  it('teamChoices keeps the people on the job first, even from another garage (QA, Dec 2026)', () => {
    const row = (id: string, garage: typeof pulilan | null) => ({ mechanicId: id, name: id, garage, isActive: true, assignable: true, total: 0, occupied: false });
    const rows = [row('local1', pulilan), row('away', marikina), row('local2', pulilan), row('away2', marikina)];
    expect(teamChoices(rows, new Set(['away']), { id: 'g1' }).map((r) => r.mechanicId)).toEqual(['away', 'local1', 'local2', 'away2']);
  });
  it('teamBadge follows the tick: On it now, Coming off, Adding', () => {
    const onIt = new Set(['on']);
    expect(teamBadge({ mechanicId: 'on', garage: pulilan }, onIt, new Set(['on']), { id: 'g1' })).toBe('On it now');
    expect(teamBadge({ mechanicId: 'on', garage: pulilan }, onIt, new Set(), { id: 'g1' })).toBe('Coming off');
    expect(teamBadge({ mechanicId: 'new', garage: pulilan }, onIt, new Set(['new']), { id: 'g1' })).toBe('Adding');
    expect(teamBadge({ mechanicId: 'new', garage: marikina }, onIt, new Set(['new']), { id: 'g1' })).toBe('Adding, from Marikina');
    expect(teamBadge({ mechanicId: 'new', garage: marikina }, onIt, new Set(), { id: 'g1' })).toBe('from Marikina');
    expect(teamBadge({ mechanicId: 'new', garage: pulilan }, onIt, new Set(), { id: 'g1' })).toBeNull();
  });
});

describe('OTHER_GARAGE', () => {
  it('reads the garage from a 403', () => {
    expect(otherGarageOf({ response: { status: 403, data: { code: 'OTHER_GARAGE', garage: 'Pulilan' } } })).toEqual({ garage: 'Pulilan' });
    expect(otherGarageOf({ response: { status: 403, data: { code: 'OTHER_GARAGE', garage: { name: 'Pulilan' } } } })).toEqual({ garage: 'Pulilan' });
    expect(otherGarageOf({ response: { status: 403, data: { code: 'OTHER_GARAGE' } } })).toEqual({ garage: 'another garage' });
    expect(otherGarageOf({ response: { status: 403, data: { code: 'NO' } } })).toBeNull();
    expect(otherGarageOf(new Error('x'))).toBeNull();
  });
});

describe('offline narrowing', () => {
  it('filters tickets by garage id, else by garageLocation name', () => {
    const rows = [{ id: 1, garage: pulilan }, { id: 2, garage: marikina }, { id: 3, garageLocation: 'Pulilan' }, { id: 4, garageLocation: 'Marikina' }];
    expect(ticketsInGarage(rows, pulilan).map((r) => r.id)).toEqual([1, 3]);
    expect(ticketsInGarage(rows, null)).toBe(rows);
  });
  it('keeps people from the pick, unset, or on a shown ticket', () => {
    const roster = [{ mechanicId: 'a', garage: pulilan }, { mechanicId: 'b', garage: marikina }, { mechanicId: 'c', garage: null }, { mechanicId: 'd', garage: marikina }];
    const out = rosterInGarage(roster, [{ mechanics: [{ id: 'd' }] }], pulilan);
    expect(out.map((r) => r.mechanicId)).toEqual(['a', 'c', 'd']);
  });
});
