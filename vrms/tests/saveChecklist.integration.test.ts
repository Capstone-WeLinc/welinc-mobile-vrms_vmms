// VRMS spec 0035 child 0002, AC-22: Save on Edit steps only says saved once the server took it.
import { saveChecklist } from '../actions';
import { syncNow } from '../sync/engine';

const mockQueue = { waiting: [] as { id: string }[], refused: [] as { id: string }[] };
jest.mock('../sync/engine', () => ({ outboxChanged: jest.fn(), syncNow: jest.fn() }));
jest.mock('../repositories/outbox', () => ({
  enqueue: async () => {
    mockQueue.waiting = [{ id: 'row' }];
    mockQueue.refused = [];
    return { id: 'row' };
  },
  waitingRowsFor: async () => mockQueue.waiting,
  notAppliedRows: async () => mockQueue.refused,
}));

const sync = syncNow as jest.Mock;
const save = (online = true) => saveChecklist('me', 't1', { issueId: 'i1', checklistVersion: 1, steps: [] }, online);
const answer = (refused: boolean) => async () => {
  mockQueue.refused = refused ? mockQueue.waiting : [];
  mockQueue.waiting = [];
};

beforeEach(() => sync.mockReset());
afterEach(() => jest.useRealTimers());

it('tells saved from refused once the server answered', async () => {
  sync.mockImplementation(answer(false));
  expect(await save()).toEqual({ state: 'saved' });
  sync.mockImplementation(answer(true));
  expect(await save()).toEqual({ state: 'refused', row: { id: 'row' } });
});

it('is waiting offline, when the send fails, and when the server takes too long', async () => {
  expect(await save(false)).toEqual({ state: 'waiting' });
  expect(sync).not.toHaveBeenCalled();
  sync.mockRejectedValue(new Error('no connection'));
  expect(await save()).toEqual({ state: 'waiting' });
  jest.useFakeTimers();
  sync.mockReturnValue(new Promise(() => undefined));
  const slow = save();
  await jest.advanceTimersByTimeAsync(8_000);
  expect(await slow).toEqual({ state: 'waiting' });
});
