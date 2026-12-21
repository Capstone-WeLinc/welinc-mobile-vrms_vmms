// VRMS spec 0035 child 0002, AC-24: the known fixes load ahead, after the tickets that link them.
import { prefetchDetails } from '../sync/prefetch';

let mockEpoch = 0;
const mockSaved: unknown[] = [];
jest.mock('../../services/mobileAuthRefresh', () => ({ sessionEpoch: () => mockEpoch }));

const mockCalls: string[] = [];
jest.mock('../api/client', () => ({
  vrmsApi: {
    get: async (url: string) => {
      mockCalls.push(url);
      return { data: {} };
    },
  },
}));
jest.mock('../repositories/ticketCache', () => ({
  readMeta: async () => ({ reasons: [], people: [], savedAt: new Date().toISOString() }),
  idsNeedingDetail: async () => ['t1'],
  saveDetail: async (...args: unknown[]) => void mockSaved.push(args),
  entryIdsNeedingCopy: async () => ['k1'],
  saveKnowledgeEntry: async () => undefined,
}));

it('saves each linked known fix after the ticket details', async () => {
  await prefetchDetails('me');
  expect(mockCalls).toEqual(['/vrms/repairs/t1', '/vrms/knowledge/entries/k1']);
});

it('saves nothing that answers after a sign out', async () => {
  mockSaved.length = 0;
  const run = prefetchDetails('me');
  mockEpoch += 1;
  await run;
  expect(mockSaved).toEqual([]);
});
