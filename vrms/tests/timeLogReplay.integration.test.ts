// Spec 0039, Part 1: time.start and time.pause replay, switch, move carrying clock,
// move already done, alreadyRunning in-pass rewrite, AC-13 chain, trimmed notes,
// retry after lost answer, detail-before-remove with fallback patch, and ticks with `at`.
import { replayPass, type OutboxStore, type ReplayApi } from '../sync/replay';
import { applyWaiting } from '../sync/overlay';
import {
  LATER_MOVE_REASON,
  LATER_TIME_REASON,
  NO_LONGER_ON_TICKET,
  failureOutcome,
  type OutboxKind,
  type OutboxRow,
  type StepPayload,
  type TimePausePayload,
  type TimeStartPayload,
} from '../sync/replayRules';
import {
  patchTicketTimePause,
  patchTicketTimeStart,
  withMoveClock,
} from '../logic/timeLog';
import { refusedTitle } from '../logic/refused';
import type {
  TicketDetail,
  TimeLogEntry,
  TimePauseResponse,
  TimeStartResponse,
  TimeSwitched,
} from '../types';

const OWNER = 'u1';
const NOW = new Date('2026-12-08T04:00:00.000Z'); // 12:00 Manila
let seq = 0;

function row(
  kind: OutboxKind,
  targetId: string,
  payload: unknown,
  over: Partial<OutboxRow> = {},
): OutboxRow {
  seq += 1;
  return {
    id: `row-${seq}`,
    system: 'vrms',
    owner_user_id: OWNER,
    kind,
    target_id: targetId,
    payload: JSON.stringify(payload),
    base_status: null,
    file_path: null,
    state: 'waiting',
    attempts: 0,
    next_try_at: '2026-12-08T00:00:00.000Z',
    last_error: null,
    created_at: `2026-12-08T01:00:${String(seq).padStart(2, '0')}.000Z`,
    updated_at: '2026-12-08T01:00:00.000Z',
    ...over,
  };
}

function makeEntry(over: Partial<TimeLogEntry> = {}): TimeLogEntry {
  return {
    id: 'e1',
    mechanicId: 'm1',
    mechanicName: 'Tech 1',
    startedAt: '2026-12-08T01:00:00.000Z', // 09:00 Manila
    endedAt: null,
    seconds: 0,
    startSource: 'PHONE',
    endSource: null,
    endReason: null,
    marks: {
      web: false,
      offline: false,
      adjusted: false,
      backdated: false,
      autoStoppedAt: null,
      corrected: null,
      removed: null,
    },
    ...over,
  };
}

function ticketDetail(id: string, status = 'IN_PROGRESS', entries: TimeLogEntry[] = []): TicketDetail {
  const running = entries.find((e) => e.endedAt === null && !e.marks.removed) ?? null;
  const mineSeconds = entries.filter((e) => !e.marks.removed).reduce((s, e) => s + e.seconds, 0);
  return {
    id,
    repairNumber: `R-${id}`,
    status,
    vehiclePlate: id === 't1' ? 'ABC 1234' : 'XYZ 9876',
    vehicleModel: 'Isuzu',
    driverName: null,
    garageLocation: 'Main',
    priority: 'MEDIUM',
    dueAt: null,
    issueDescription: 'Brakes',
    updatedAt: '2026-12-08T02:00:00.000Z',
    closedAt: null,
    issues: [{ id: 'i1', description: 'Brakes', categoryName: null, knowledgeEntry: null, steps: [{ id: 's1', position: 1, text: 'Inspect', checkedAt: null }], resolutionNote: null, hoursSpent: null, followedKnownFix: null, resolvedAt: null }],
    mechanics: [{ id: 'm1', name: 'Tech 1' }],
    moves: [],
    workStartedAt: status === 'IN_PROGRESS' ? '2026-12-08T01:00:00.000Z' : null,
    timeLog: {
      asOf: '2026-12-08T02:00:00.000Z',
      entries,
      totals: {
        allSeconds: mineSeconds,
        perPerson: [
          {
            mechanicId: 'm1',
            name: 'Tech 1',
            isMe: true,
            seconds: mineSeconds,
            running: Boolean(running),
            runningSince: running?.startedAt ?? null,
            lastEndedAt: entries.filter((e) => e.endedAt).at(-1)?.endedAt ?? null,
          },
        ],
      },
      mineSeconds,
      myRunningEntryId: running?.id ?? null,
      can: { clock: status === 'IN_PROGRESS', manage: false },
      rules: { shiftStartMinutes: 420, shiftEndMinutes: 1020, backdateMaxMinutes: 120 },
    },
  };
}

function fakeStore(rows: OutboxRow[], cache: Map<string, TicketDetail> = new Map()) {
  const log: string[] = [];
  const notes: OutboxRow[] = [];
  const store: OutboxStore = {
    dueTickets: async (owner, now) => [
      ...new Set(
        rows
          .filter((r) => r.owner_user_id === owner && r.state === 'waiting' && r.next_try_at <= now)
          .map((r) => r.target_id),
      ),
    ],
    waitingRows: async (owner, ticket) =>
      rows
        .filter((r) => r.owner_user_id === owner && r.target_id === ticket && r.state === 'waiting')
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    markSending: async (id) => {
      rows.find((r) => r.id === id)!.state = 'sending';
    },
    remove: async (r) => {
      log.push(`remove ${r.kind} ${r.target_id}`);
      const idx = rows.indexOf(r);
      if (idx >= 0) rows.splice(idx, 1);
    },
    retryLater: async (id, attempts, at, error) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: 'waiting', attempts, next_try_at: at, last_error: error });
    },
    notApplied: async (id, reason) => {
      Object.assign(rows.find((r) => r.id === id)!, { state: 'not_applied', last_error: reason });
    },
    saveDetail: async (_owner, detail) => {
      log.push(`saveDetail ${detail.id}`);
      cache.set(detail.id, detail);
    },
    applyStep: async (_owner, ticket, step, checkedAt) => {
      log.push(`applyStep ${ticket} ${step.stepId} ${checkedAt ?? 'null'}`);
    },
    rewriteTimeEntryId: async (owner, ticketId, oldId, newId) => {
      log.push(`rewrite ${ticketId} ${oldId}->${newId}`);
      for (const r of rows) {
        if (r.owner_user_id !== owner || r.target_id !== ticketId || r.state === 'not_applied') continue;
        if (r.kind !== 'time.start' && r.kind !== 'time.pause') continue;
        const parsed = JSON.parse(r.payload) as TimeStartPayload | TimePausePayload;
        if (parsed.entryId === oldId) {
          r.payload = JSON.stringify({ ...parsed, entryId: newId });
        }
      }
    },
    recordTrimmedNote: async (owner, ticketId, sourceRowId, kind, reason) => {
      log.push(`note ${ticketId} ${reason}`);
      const noteRow: OutboxRow = {
        id: `trimmed-${sourceRowId}`,
        system: 'vrms',
        owner_user_id: owner,
        kind,
        target_id: ticketId,
        payload: JSON.stringify({ trimmed: true }),
        base_status: null,
        file_path: null,
        state: 'not_applied',
        attempts: 0,
        next_try_at: NOW.toISOString(),
        last_error: reason,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
      };
      notes.push(noteRow);
      rows.push(noteRow);
    },
    applyTimeStart: async (_owner, ticketId, answer, payload) => {
      log.push(`applyTimeStart ${ticketId} ${answer.entry?.id ?? payload.entryId}`);
      const existing = cache.get(ticketId);
      if (existing) cache.set(ticketId, patchTicketTimeStart(existing, answer, payload, NOW.toISOString()));
    },
    applyTimePause: async (_owner, ticketId, answer, payload) => {
      log.push(`applyTimePause ${ticketId} ${payload.entryId}`);
      const existing = cache.get(ticketId);
      if (existing) cache.set(ticketId, patchTicketTimePause(existing, answer, payload, NOW.toISOString()));
    },
    applyTimeSwitched: async (_owner, switched, endedAt) => {
      log.push(`applyTimeSwitched ${switched.ticketId} ${switched.entryId} ${endedAt}`);
    },
  };
  return { store, log, notes, cache };
}

function fakeApi(over: Partial<ReplayApi> = {}): ReplayApi & { calls: string[]; switched: TimeSwitched[] } {
  const calls: string[] = [];
  const switched: TimeSwitched[] = [];
  return {
    calls,
    switched,
    readTicket: async (id) => {
      calls.push(`read ${id}`);
      return ticketDetail(id, 'IN_PROGRESS');
    },
    move: async (id, body) => {
      calls.push(['move', id, body.status, body.clockEntryId, body.clockAt].filter(Boolean).join(' '));
      return ticketDetail(id, String(body.status));
    },
    tick: async (id, step) => {
      calls.push(`tick ${id} ${step.stepId} ${step.at ?? ''}`.trim());
      return { checkedAt: step.checked ? (step.at ?? NOW.toISOString()) : null };
    },
    uploadPhoto: async (id) => {
      calls.push(`photo ${id}`);
    },
    saveChecklist: async (id) => ticketDetail(id),
    movePhoto: async () => undefined,
    removePhoto: async () => undefined,
    requestTransfer: async () => undefined,
    withdrawTransfer: async () => undefined,
    suggest: async () => undefined,
    startTime: async (id, body): Promise<TimeStartResponse> => {
      calls.push(`start ${id} ${body.entryId} ${body.at}${body.backdated ? ' backdated' : ''}`);
      return {
        entry: makeEntry({ id: body.entryId, startedAt: body.at }),
        alreadyRunning: false,
        switched: null,
        adjusted: false,
        trimmed: [],
      };
    },
    pauseTime: async (id, body): Promise<TimePauseResponse> => {
      calls.push(`pause ${id} ${body.entryId} ${body.at}`);
      return {
        entry: makeEntry({ id: body.entryId, endedAt: body.at, seconds: 1800, endSource: 'PHONE', endReason: 'PAUSE' }),
        deleted: false,
        adjusted: false,
        trimmed: [],
      };
    },
    onClockSwitched: (info) => {
      switched.push(info);
    },
    ...over,
  };
}

const serverError = (status: number, code: string, serverMessage: string) =>
  Object.assign(new Error(serverMessage), { status, code, serverMessage });

describe('start and pause replay (Part 1.1, 1.9)', () => {
  it('replays start then pause in order, saving fresh detail before removing each row', async () => {
    const startAt = '2026-12-08T01:00:00.000Z';
    const pauseAt = '2026-12-08T02:00:00.000Z';
    const rows = [
      row('time.start', 't1', { entryId: 'e1', at: startAt, source: 'PHONE' }),
      row('time.pause', 't1', { entryId: 'e1', at: pauseAt, source: 'PHONE' }),
    ];
    const { store, log } = fakeStore(rows);
    const api = fakeApi();
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 2, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual([
      `start t1 e1 ${startAt}`,
      'read t1',
      `pause t1 e1 ${pauseAt}`,
      'read t1',
    ]);
    // Detail saved BEFORE the outbox row is removed so the clock never flickers
    expect(log).toEqual([
      'saveDetail t1',
      'remove time.start t1',
      'saveDetail t1',
      'remove time.pause t1',
    ]);
    expect(rows).toHaveLength(0);
  });

  it('falls back to patching cached ticket when readTicket fails after start or pause succeeded', async () => {
    const startAt = '2026-12-08T01:00:00.000Z';
    const pauseAt = '2026-12-08T01:30:00.000Z';
    const cache = new Map([['t1', ticketDetail('t1', 'IN_PROGRESS')]]);
    const rows = [
      row('time.start', 't1', { entryId: 'e1', at: startAt, source: 'PHONE' }),
      row('time.pause', 't1', { entryId: 'e1', at: pauseAt, source: 'PHONE' }),
    ];
    const { store, log } = fakeStore(rows, cache);
    const api = fakeApi({
      readTicket: async () => Promise.reject(new Error('network blip')),
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 2, notApplied: 0, waiting: 0 });
    expect(log).toEqual([
      'applyTimeStart t1 e1',
      'remove time.start t1',
      'applyTimePause t1 e1',
      'remove time.pause t1',
    ]);
    const cached = cache.get('t1')!;
    expect(cached.timeLog?.myRunningEntryId).toBeNull();
    expect(cached.timeLog?.entries[0]?.endedAt).toBe(pauseAt);
  });
});

describe('the switch across two trucks (Part 1.3)', () => {
  it('replays truck A pause and truck B start in their own lanes and syncs switched ticket', async () => {
    const switchAt = '2026-12-08T02:00:00.000Z';
    const rows = [
      row('time.pause', 't1', { entryId: 'e-a', at: switchAt, source: 'PHONE' }),
      row('time.start', 't2', { entryId: 'e-b', at: switchAt, source: 'PHONE' }),
    ];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      startTime: async (id, body) => {
        api.calls.push(`start ${id} ${body.entryId}`);
        return {
          entry: makeEntry({ id: body.entryId, startedAt: body.at }),
          alreadyRunning: false,
          switched: { entryId: 'e-a', ticketId: 't1', plate: 'ABC 1234' },
          adjusted: false,
          trimmed: [],
        };
      },
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 2, notApplied: 0, waiting: 0 });
    expect(api.calls).toContain(`pause t1 e-a ${switchAt}`);
    expect(api.calls).toContain('start t2 e-b');
    expect(api.switched).toEqual([{ entryId: 'e-a', ticketId: 't1', plate: 'ABC 1234' }]);
  });
});

describe('moves carrying the clock (Part 1.2, 1.4)', () => {
  it('attaches clock fields on Start work, Resume and leaving In progress only when timeLog exists', () => {
    const at = '2026-12-08T01:00:00.000Z';
    const startWork = withMoveClock('ASSIGNED', 'IN_PROGRESS', true, { status: 'IN_PROGRESS' }, 'e1', at);
    expect(startWork).toEqual({
      payload: { status: 'IN_PROGRESS', clockEntryId: 'e1', clockAt: at, clockSource: 'PHONE' },
      startsClock: true,
      clockEntryId: 'e1',
    });

    const resume = withMoveClock('ON_HOLD', 'IN_PROGRESS', true, { status: 'IN_PROGRESS' }, 'e2', at);
    expect(resume.startsClock).toBe(true);
    expect(resume.payload).toMatchObject({ clockEntryId: 'e2', clockAt: at, clockSource: 'PHONE' });

    const sendVerify = withMoveClock('IN_PROGRESS', 'FOR_VERIFICATION', true, { status: 'FOR_VERIFICATION' }, 'e3', at);
    expect(sendVerify.startsClock).toBe(false);
    expect(sendVerify.payload).toEqual({ status: 'FOR_VERIFICATION', clockAt: at, clockSource: 'PHONE' });

    // Chief return (FOR_VERIFICATION -> IN_PROGRESS) starts nobody's clock
    const chiefReturn = withMoveClock('FOR_VERIFICATION', 'IN_PROGRESS', true, { status: 'IN_PROGRESS' }, 'e4', at);
    expect(chiefReturn.startsClock).toBe(false);
    expect(chiefReturn.payload).toEqual({ status: 'IN_PROGRESS' });

    // Pre-update cached ticket without timeLog: no new fields sent
    const legacy = withMoveClock('ASSIGNED', 'IN_PROGRESS', false, { status: 'IN_PROGRESS' }, 'e5', at);
    expect(legacy.startsClock).toBe(false);
    expect(legacy.payload).toEqual({ status: 'IN_PROGRESS' });
  });

  it('replays a move carrying clockEntryId and clockAt without queuing a separate start', async () => {
    const at = '2026-12-08T01:00:00.000Z';
    const rows = [
      row(
        'ticket.status',
        't1',
        { status: 'IN_PROGRESS', clockEntryId: 'e1', clockAt: at, clockSource: 'PHONE' },
        { base_status: 'ASSIGNED' },
      ),
    ];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      readTicket: async (id) => ticketDetail(id, 'ASSIGNED'),
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual([`move t1 IN_PROGRESS e1 ${at}`]);
  });

  it('sends time.start with the same entryId and time when moveDecision answers done (already In progress)', async () => {
    const at = '2026-12-08T01:00:00.000Z';
    const rows = [
      row(
        'ticket.status',
        't1',
        { status: 'IN_PROGRESS', clockEntryId: 'e-move', clockAt: at, clockSource: 'PHONE' },
        { base_status: 'ASSIGNED' },
      ),
    ];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      // Already In progress on the web!
      readTicket: async (id) => {
        api.calls.push(`read ${id}`);
        return ticketDetail(id, 'IN_PROGRESS');
      },
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual(['read t1', `start t1 e-move ${at}`, 'read t1']);
  });
});

describe('alreadyRunning rewrites waiting time rows in the same pass (Part 1.5, AC-5)', () => {
  it('rewrites the pause later in the same pass to the server running entry id', async () => {
    const rows = [
      row('time.start', 't1', { entryId: 'e-local', at: '2026-12-08T01:00:00.000Z', source: 'PHONE' }),
      row('time.pause', 't1', { entryId: 'e-local', at: '2026-12-08T02:00:00.000Z', source: 'PHONE' }),
    ];
    const { store, log } = fakeStore(rows);
    const api = fakeApi({
      startTime: async (id, body) => {
        api.calls.push(`start ${id} ${body.entryId}`);
        return {
          entry: makeEntry({ id: 'e-server', startedAt: '2026-12-08T00:45:00.000Z' }),
          alreadyRunning: true,
          switched: null,
          adjusted: false,
          trimmed: [],
        };
      },
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 2, notApplied: 0, waiting: 0 });
    expect(log).toContain('rewrite t1 e-local->e-server');
    expect(api.calls).toEqual([
      'start t1 e-local',
      'read t1',
      'pause t1 e-server 2026-12-08T02:00:00.000Z',
      'read t1',
    ]);
  });
});

describe('AC-13 dependency chain (Part 1.6)', () => {
  it('marks later time rows Not applied when an earlier move was Not applied', async () => {
    const rows = [
      row(
        'ticket.status',
        't1',
        { status: 'IN_PROGRESS', clockEntryId: 'e1', clockAt: '2026-12-08T01:00:00.000Z', clockSource: 'PHONE' },
        { base_status: 'ASSIGNED' },
      ),
      row('time.pause', 't1', { entryId: 'e1', at: '2026-12-08T01:30:00.000Z', source: 'PHONE' }),
      row('time.start', 't1', { entryId: 'e2', at: '2026-12-08T02:00:00.000Z', source: 'PHONE' }),
    ];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      readTicket: async (id) => ticketDetail(id, 'CANCELLED'),
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 0, notApplied: 3, waiting: 0 });
    expect(rows[1].state).toBe('not_applied');
    expect(rows[1].last_error).toBe(LATER_MOVE_REASON);
    expect(rows[2].state).toBe('not_applied');
    expect(rows[2].last_error).toBe(LATER_MOVE_REASON);
    expect(api.calls).toEqual([]);
  });

  it('marks matching pause Not applied after standalone time.start fails, without blocking moves, ticks or photos', async () => {
    const rows = [
      row('time.start', 't1', { entryId: 'e-bad', at: '2026-12-08T01:00:00.000Z', source: 'PHONE' }),
      row('time.pause', 't1', { entryId: 'e-bad', at: '2026-12-08T01:30:00.000Z', source: 'PHONE' }),
      row('ticket.step', 't1', { issueId: 'i1', stepId: 's1', checked: true, at: '2026-12-08T01:35:00.000Z' }),
      row('ticket.photo', 't1', { group: 'AFTER', takenAt: '2026-12-08T01:40:00.000Z' }, { file_path: 'file:///after.jpg' }),
      row(
        'ticket.status',
        't1',
        { status: 'FOR_VERIFICATION', clockAt: '2026-12-08T01:45:00.000Z', clockSource: 'PHONE' },
        { base_status: 'IN_PROGRESS' },
      ),
    ];
    const { store } = fakeStore(rows);
    const api = fakeApi({
      startTime: async () => Promise.reject(serverError(409, 'NOTHING_LEFT', 'That time was already covered.')),
    });
    const res = await replayPass(OWNER, store, api, NOW);
    expect(res).toEqual({ sent: 3, notApplied: 2, waiting: 0 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'time.start', state: 'not_applied', last_error: 'That time was already covered.' });
    expect(rows[1]).toMatchObject({ kind: 'time.pause', state: 'not_applied', last_error: LATER_TIME_REASON });
    expect(api.calls).toContain('tick t1 s1 2026-12-08T01:35:00.000Z');
    expect(api.calls).toContain('photo t1');
    expect(api.calls).toContain('move t1 FOR_VERIFICATION 2026-12-08T01:45:00.000Z');
  });
});

describe('trimmed note (Part 1.7, AC-12)', () => {
  it('stores a dismissible note in Manila time, counts the row as sent and never sends it again', async () => {
    // 02:00Z to 02:20Z = 10:00 to 10:20 Asia/Manila
    const rows = [
      row('time.start', 't1', { entryId: 'e1', at: '2026-12-08T01:30:00.000Z', source: 'PHONE' }),
    ];
    const { store, notes } = fakeStore(rows);
    const api = fakeApi({
      startTime: async (id, body) => {
        api.calls.push(`start ${id} ${body.entryId}`);
        return {
          entry: makeEntry({ id: body.entryId, startedAt: body.at }),
          alreadyRunning: false,
          switched: null,
          adjusted: true,
          trimmed: [{ from: '2026-12-08T02:00:00.000Z', to: '2026-12-08T02:20:00.000Z' }],
        };
      },
    });
    const first = await replayPass(OWNER, store, api, NOW);
    expect(first).toEqual({ sent: 1, notApplied: 0, waiting: 0 });
    expect(notes).toHaveLength(1);
    expect(notes[0].state).toBe('not_applied');
    expect(notes[0].last_error).toBe('Trimmed 10:00 to 10:20: you already had time logged then');
    expect(refusedTitle(notes[0], { issues: [] })).toBe('Clock trimmed');

    // Second pass must never send the row or note again
    api.calls.length = 0;
    const second = await replayPass(OWNER, store, api, new Date(NOW.getTime() + 60_000));
    expect(second).toEqual({ sent: 0, notApplied: 0, waiting: 0 });
    expect(api.calls).toEqual([]);
  });
});

describe('retry after a lost answer and failure codes (Part 1.8)', () => {
  it('keeps the exact same entryId and time when retrying after a lost answer or 5xx', async () => {
    const fixedAt = '2026-12-08T01:12:34.000Z';
    const rows = [
      row('time.start', 't1', { entryId: 'fixed-uuid', at: fixedAt, source: 'PHONE' }),
    ];
    const { store } = fakeStore(rows);
    const sentBodies: TimeStartPayload[] = [];
    let attempt = 0;
    const api = fakeApi({
      startTime: async (_id, body) => {
        attempt += 1;
        sentBodies.push({ ...body });
        if (attempt === 1) throw new Error('Network dropped before response');
        if (attempt === 2) throw Object.assign(new Error('503'), { status: 503 });
        return {
          entry: makeEntry({ id: body.entryId, startedAt: body.at }),
          alreadyRunning: false,
          switched: null,
          adjusted: false,
          trimmed: [],
        };
      },
    });
    await replayPass(OWNER, store, api, NOW);
    expect(rows[0].state).toBe('waiting');
    await replayPass(OWNER, store, api, new Date(NOW.getTime() + 5_000));
    expect(rows[0].state).toBe('waiting');
    await replayPass(OWNER, store, api, new Date(NOW.getTime() + 40_000));
    expect(rows).toHaveLength(0);
    expect(sentBodies).toEqual([
      { entryId: 'fixed-uuid', at: fixedAt, source: 'PHONE' },
      { entryId: 'fixed-uuid', at: fixedAt, source: 'PHONE' },
      { entryId: 'fixed-uuid', at: fixedAt, source: 'PHONE' },
    ]);
  });

  it('maps 403 NOT_ASSIGNED, 409s, 400 BACKDATE_TOO_FAR, 404 ENTRY_NOT_FOUND and 5xx properly', () => {
    expect(failureOutcome('time.start', 403, 'Not assigned', 'NOT_ASSIGNED')).toEqual({
      outcome: 'not_applied',
      reason: NO_LONGER_ON_TICKET,
    });
    expect(failureOutcome('time.start', 409, 'Ticket is not In progress.', 'TICKET_NOT_IN_PROGRESS')).toEqual({
      outcome: 'not_applied',
      reason: 'Ticket is not In progress.',
    });
    expect(failureOutcome('time.start', 409, 'Overlapped completely.', 'NOTHING_LEFT')).toEqual({
      outcome: 'not_applied',
      reason: 'Overlapped completely.',
    });
    expect(failureOutcome('time.start', 409, 'Entry id already used.', 'ENTRY_ID_TAKEN')).toEqual({
      outcome: 'not_applied',
      reason: 'Entry id already used.',
    });
    expect(failureOutcome('time.start', 400, 'Backdate exceeds 120 minutes.', 'BACKDATE_TOO_FAR')).toEqual({
      outcome: 'not_applied',
      reason: 'Backdate exceeds 120 minutes.',
    });
    expect(failureOutcome('time.pause', 404, 'Entry not found.', 'ENTRY_NOT_FOUND')).toEqual({
      outcome: 'not_applied',
      reason: 'Entry not found.',
    });
    expect(failureOutcome('time.start', undefined, null, null).outcome).toBe('retry');
    expect(failureOutcome('time.pause', 502, null, null).outcome).toBe('retry');
  });
});

describe('ticks carry tap time `at` (Part 1.10)', () => {
  it('draws the tap time in overlay and passes it through replay', async () => {
    const tapAt = '2026-12-08T01:40:00.000Z';
    const stepRow = row('ticket.step', 't1', { issueId: 'i1', stepId: 's1', checked: true, at: tapAt } satisfies StepPayload);
    const overlaid = applyWaiting(ticketDetail('t1'), [stepRow]);
    expect(overlaid.issues[0].steps[0].checkedAt).toBe(tapAt);

    const { store } = fakeStore([stepRow]);
    const api = fakeApi();
    await replayPass(OWNER, store, api, NOW);
    expect(api.calls).toEqual([`tick t1 s1 ${tapAt}`]);
  });

  it('names time rows cleanly in Not applied', () => {
    expect(refusedTitle(row('time.start', 't1', { entryId: 'e1', at: 'x', source: 'PHONE' }), { issues: [] })).toBe('Clock started');
    expect(refusedTitle(row('time.pause', 't1', { entryId: 'e1', at: 'x', source: 'PHONE' }), { issues: [] })).toBe('Clock paused');
  });
});
