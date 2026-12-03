// VRMS spec 0035 child 0002, AC-21: the transfer form's reasons and people are kept for offline.
import { vrmsApi } from '../api/client';
import { fetchTransferOptions, prefetchTransferOptions } from '../api/endpoints';

const mockMeta = new Map<string, unknown>();
jest.mock('../api/client', () => ({ vrmsApi: { get: jest.fn() } }));
jest.mock('../repositories/ticketCache', () => ({
  readMeta: async (key: string) => mockMeta.get(key) ?? null,
  writeMeta: async (key: string, value: unknown) => void mockMeta.set(key, value),
}));

const get = vrmsApi.get as jest.Mock;
const reasons = [{ id: 'r1', name: 'Needs other skills' }];
const people = [{ id: 'm1', name: 'Carl Santos', openCount: 0, busy: false }];

beforeEach(() => {
  mockMeta.clear();
  get.mockReset();
  get.mockImplementation(async (url: string) => ({ data: url.includes('lookups') ? reasons : people }));
});

it('keeps the last people when only their list fails to load', async () => {
  await fetchTransferOptions();
  get.mockImplementation(async (url: string) => {
    if (url.includes('lookups')) return { data: reasons };
    throw new Error('no people');
  });
  expect(await fetchTransferOptions()).toMatchObject({ reasons, people });
});

it('loads ahead once, then again only after 12 hours', async () => {
  await prefetchTransferOptions();
  await prefetchTransferOptions();
  expect(get).toHaveBeenCalledTimes(2);
  await prefetchTransferOptions(new Date(Date.now() + 13 * 60 * 60 * 1000));
  expect(get).toHaveBeenCalledTimes(4);
});
