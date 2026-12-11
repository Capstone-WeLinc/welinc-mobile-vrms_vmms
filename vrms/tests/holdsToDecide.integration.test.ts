// VRMS spec 0049, AC-23: the chief's holds to decide, from GET /vrms/holds/to-decide or, on a
// server without it, from the On hold list; plus the hold reasons kept for the form offline.
import { vrmsApi } from '../api/client';
import { fetchHoldReasons, prefetchHoldReasons, readHoldReasons } from '../api/endpoints';
import { fetchHoldsToDecide } from '../api/holds';

const mockMeta = new Map<string, unknown>();
jest.mock('../api/client', () => ({ vrmsApi: { get: jest.fn() } }));
jest.mock('../repositories/ticketCache', () => ({
  readMeta: async (key: string) => mockMeta.get(key) ?? null,
  writeMeta: async (key: string, value: unknown) => void mockMeta.set(key, value),
}));

const get = vrmsApi.get as jest.Mock;
const listed = [{ holdId: 'h1', ticketId: 't1', plate: 'NBT 6340', reasonName: 'Waiting for parts', requestedByName: 'Ana', startedAt: '2026-12-10T01:00:00Z', endedAt: null, expectedAt: '2026-12-12T00:00:00Z', late: false }];

beforeEach(() => {
  mockMeta.clear();
  get.mockReset();
});

it('reads the route, with the picked garage', async () => {
  get.mockResolvedValue({ data: listed });
  expect(await fetchHoldsToDecide('g1')).toEqual(listed);
  expect(get).toHaveBeenCalledWith('/vrms/holds/to-decide', { params: { garageId: 'g1' } });
});

it('falls back on the On hold list when the route is missing', async () => {
  get.mockImplementation(async (url: string) => {
    if (url === '/vrms/holds/to-decide') throw { response: { status: 404 } };
    return {
      data: {
        total: 2,
        data: [
          { id: 't2', status: 'ON_HOLD', vehiclePlate: 'ABC 1', hold: { reasonName: 'Other', startedAt: '2026-12-10T00:00:00Z', expectedAt: '2026-12-11T00:00:00Z', decision: 'PENDING', late: true } },
          { id: 't3', status: 'ON_HOLD', vehiclePlate: 'ABC 2', hold: { reasonName: 'Other', startedAt: '2026-12-09T00:00:00Z', expectedAt: '2026-12-11T00:00:00Z', decision: 'CONFIRMED', late: false } },
        ],
      },
    };
  });
  const items = await fetchHoldsToDecide(null);
  expect(items).toEqual([expect.objectContaining({ ticketId: 't2', holdId: null, late: true })]);
  expect(get).toHaveBeenLastCalledWith('/vrms/repairs', { params: { view: 'onhold', limit: 100 } });
});

it('any other failure is thrown, not hidden by the fallback', async () => {
  get.mockRejectedValue({ response: { status: 500 } });
  await expect(fetchHoldsToDecide(null)).rejects.toEqual({ response: { status: 500 } });
  expect(get).toHaveBeenCalledTimes(1);
});

it('keeps the hold reasons for offline and reads them fresh at most twice a day', async () => {
  const reasons = [{ id: 'r1', name: 'Waiting for parts', code: 'parts' }];
  get.mockResolvedValue({ data: reasons });
  await fetchHoldReasons();
  expect((await readHoldReasons())?.reasons).toEqual(reasons);
  await prefetchHoldReasons();
  expect(get).toHaveBeenCalledTimes(1);
});
