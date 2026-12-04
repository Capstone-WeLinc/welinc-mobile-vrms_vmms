// VRMS spec 0035 child 0002, AC-22 and AC-38: a second step edit made while the first still waits
// starts from it, and both go up; a real change by someone else still refuses them.
import { checklistPayload, draftFrom, editBase, type DraftStep } from '../logic/forms';
import { replayPass, type OutboxStore, type ReplayApi } from '../sync/replay';
import { STALE_STEPS_REASON, type ChecklistPayload, type OutboxRow } from '../sync/replayRules';
import type { TicketDetail, TicketIssue } from '../types';

const step = (id: string, position: number, text: string) => ({ id, position, text, checkedAt: null });

/** The server's rules: the version must match, a kept step keeps its id, a new one gets one. */
function server() {
  let ids = 0;
  const issue = { id: 'i1', checklistVersion: 2, steps: [step('s1', 1, 'Check the pads'), step('s2', 2, 'Bleed the lines')] } as unknown as TicketIssue;
  const write = (steps: { id?: string; text: string }[]) => {
    issue.steps = steps.map((one, index) => step(one.id ?? `new${(ids += 1)}`, index + 1, one.text.replace(/\s+/g, ' ')));
    issue.checklistVersion = issue.checklistVersion! + 1;
  };
  const read = () => JSON.parse(JSON.stringify({ id: 't1', issues: [issue] })) as TicketDetail;
  const state = { loseAnswer: false, afterSave: () => undefined as void };
  const api = {
    readTicket: async () => read(),
    saveChecklist: async (_id: string, body: ChecklistPayload) => {
      const known = new Set(issue.steps.map((one) => one.id));
      if (body.checklistVersion !== issue.checklistVersion) throw Object.assign(new Error(), { status: 409, code: 'STALE_CHECKLIST' });
      if (body.steps.some((one) => one.id && !known.has(one.id))) throw Object.assign(new Error(), { status: 400 });
      write(body.steps);
      if (state.loseAnswer) {
        state.loseAnswer = false;
        throw new Error('timeout');
      }
      const answer = read();
      state.afterSave();
      return answer;
    },
  } as unknown as ReplayApi;
  return { issue, api, write, state, texts: () => issue.steps.map((one) => `${one.id} ${one.text}`) };
}

function queue(api: ReplayApi) {
  const rows: OutboxRow[] = [];
  const store = {
    dueTickets: async () => ['t1'],
    waitingRows: async () => rows.filter((row) => row.state === 'waiting'),
    markSending: async () => undefined,
    remove: async (row: OutboxRow) => void rows.splice(rows.indexOf(row), 1),
    retryLater: async () => undefined,
    notApplied: async (id: string, reason: string) => void Object.assign(rows.find((row) => row.id === id)!, { state: 'not_applied', last_error: reason }),
    saveDetail: async () => undefined,
  } as unknown as OutboxStore;
  const add = (payload: ChecklistPayload) => {
    const row = { id: `r${rows.length}${Math.random()}`, kind: 'ticket.checklist', target_id: 't1', payload: JSON.stringify(payload), state: 'waiting', attempts: 0, created_at: 'now' } as OutboxRow;
    rows.push(row);
    return row;
  };
  return { rows, add, pass: () => replayPass('me', store, api) };
}

/** Edits the issue as Edit steps does, from the phone's cached copy and the last waiting edit. */
function edit(cached: TicketIssue, waiting: OutboxRow | undefined, change: (draft: DraftStep[]) => DraftStep[]) {
  const base = editBase(cached, waiting);
  return checklistPayload(base, change(draftFrom(base.steps)));
}
const reword = (from: string, to: string) => (draft: DraftStep[]) => draft.map((one) => (one.text === from ? { ...one, text: to } : one));
const add = (text: string) => (draft: DraftStep[]) => [...draft, { key: text, text }];

function twoEdits() {
  const remote = server();
  const cached = JSON.parse(JSON.stringify(remote.issue)) as TicketIssue;
  const phone = queue(remote.api);
  const first = phone.add(edit(cached, undefined, (draft) => add('Road  test')(reword('Check the pads', 'Change the pads')(draft))));
  const second = edit(cached, first, (draft) => add('Wash the truck')(reword('Road  test', 'Road test, loaded')(draft)));
  return { remote, cached, phone, first, second };
}
const BOTH = ['s1 Change the pads', 's2 Bleed the lines', 'new1 Road test, loaded', 'new2 Wash the truck'];

it('sends both, and a step added by the first keeps its id in the second', async () => {
  const { remote, phone, second } = twoEdits();
  phone.add(second);
  expect(await phone.pass()).toMatchObject({ sent: 2, notApplied: 0 });
  expect(remote.texts()).toEqual(BOTH);
});

it('sends a third edit made on top of the second', async () => {
  const { remote, cached, phone, second } = twoEdits();
  const row = phone.add(second);
  phone.add(edit(cached, row, reword('Wash the truck', 'Wash the cab')));
  expect(await phone.pass()).toMatchObject({ sent: 3, notApplied: 0 });
  expect(remote.texts()).toEqual([...BOTH.slice(0, 3), 'new2 Wash the cab']);
});

it('sends the second when the first went up while it was being edited', async () => {
  const { remote, phone, second } = twoEdits();
  await phone.pass();
  phone.add(second);
  expect(await phone.pass()).toMatchObject({ sent: 1, notApplied: 0 });
  expect(remote.texts()).toEqual(BOTH);
});

it('refuses the second when someone changed the steps in between, and keeps their change', async () => {
  const { remote, phone, second } = twoEdits();
  phone.add(second);
  remote.state.afterSave = () => {
    remote.state.afterSave = () => undefined;
    remote.write([...remote.issue.steps, { text: 'Check the tyres' }]);
  };
  expect(await phone.pass()).toMatchObject({ sent: 1, notApplied: 1 });
  expect(phone.rows[0]!.last_error).toContain(STALE_STEPS_REASON);
  expect(remote.texts().at(-1)).toBe('new2 Check the tyres');
});

it('refuses both when someone changed the steps before either went up', async () => {
  const { remote, phone, second } = twoEdits();
  phone.add(second);
  remote.write([{ id: 's2', text: 'Bleed the lines' }]);
  expect(await phone.pass()).toMatchObject({ sent: 0, notApplied: 2 });
  expect(remote.texts()).toEqual(['s2 Bleed the lines']);
});

it('counts an edit as sent when the server took it and only the answer was lost', async () => {
  const { remote, phone, second } = twoEdits();
  phone.add(second);
  remote.state.loseAnswer = true;
  await phone.pass();
  expect(await phone.pass()).toMatchObject({ sent: 2, notApplied: 0 });
  expect(remote.texts()).toEqual(BOTH);
});
