import { teamChoices } from '../logic/chiefActions';
import { fromLabel, garageChoices, garageFirst, mechanicWithOrigin, otherGarageOf, resolvePick } from '../logic/garagePick';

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
