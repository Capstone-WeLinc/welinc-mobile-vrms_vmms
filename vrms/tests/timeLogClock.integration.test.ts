// Spec 0039, Parts 2, 3 and 4: Manila formatting, pure clock state (across midnight, offline
// shift-end/overtime cap, row-time sorting, one-clock rule, pre-update ticket without timeLog),
// every branch of AC-18 forgotten-clock time, AC-25 verify checks, and timelog.auto_stopped push.
import {
  canClockOnTicket,
  computeMyClock,
  effectiveTicketEntries,
  entryCapMs,
  forgottenClockOffer,
  formatDuration,
  formatManilaTime,
  formatTrimmedNote,
  todayDurationLabel,
} from '../logic/timeLog';
import {
  checksFor,
  checksHeading,
  flagLabel,
  usualTimeBarShare,
  verifyHoursLine,
} from '../logic/verifyChecks';
import { vrmsEventName } from '../logic/inboxGroups';
import { groupPreferences, vrmsPushData, type NotificationPreference } from '../logic/push';
import type { OutboxKind, OutboxRow } from '../sync/replayRules';
import type { TicketDetail, TimeLogEntry, TimeLogRules } from '../types';

// Helper for Asia/Manila ISO timestamps
const mnl = (dateTime: string) => new Date(`${dateTime}+08:00`);
const iso = (dateTime: string) => mnl(dateTime).toISOString();

const DEFAULT_RULES: TimeLogRules = {
  shiftStartMinutes: 7 * 60, // 07:00
  shiftEndMinutes: 17 * 60, // 17:00
  backdateMaxMinutes: 120, // 2 hours
};

let seq = 0;
function waitRow(kind: OutboxKind, ticketId: string, payload: unknown, createdAt = iso('2026-12-08T10:00:00')): OutboxRow {
  seq += 1;
  return {
    id: `w-${seq}`,
    system: 'vrms',
    owner_user_id: 'u1',
    kind,
    target_id: ticketId,
    payload: JSON.stringify(payload),
    base_status: null,
    file_path: null,
    state: 'waiting',
    attempts: 0,
    next_try_at: createdAt,
    last_error: null,
    created_at: createdAt,
    updated_at: createdAt,
  };
}

function entry(id: string, startedAt: string, endedAt: string | null, over: Partial<TimeLogEntry> = {}): TimeLogEntry {
  const seconds = endedAt ? Math.max(0, (Date.parse(endedAt) - Date.parse(startedAt)) / 1000) : 0;
  return {
    id,
    mechanicId: 'm1',
    mechanicName: 'Tech 1',
    startedAt,
    endedAt,
    seconds,
    startSource: 'PHONE',
    endSource: endedAt ? 'PHONE' : null,
    endReason: endedAt ? 'PAUSE' : null,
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

function ticket(
  id: string,
  over: {
    plate?: string;
    status?: string;
    entries?: TimeLogEntry[];
    rules?: TimeLogRules;
    canClock?: boolean;
    steps?: { id: string; text?: string; checkedAt: string | null; checkedByEmail?: string | null; checkedByMe?: boolean }[];
    noTimeLog?: boolean;
    lastEndedAt?: string | null;
  } = {},
): TicketDetail {
  const entries = over.entries ?? [];
  const mine = entries.filter((e) => e.mechanicId === 'm1' && !e.marks.removed);
  const running = mine.find((e) => e.endedAt === null) ?? null;
  const mineSeconds = mine.reduce((s, e) => s + e.seconds, 0);
  const status = over.status ?? 'IN_PROGRESS';
  const base: TicketDetail = {
    id,
    repairNumber: `R-${id}`,
    status,
    vehiclePlate: over.plate ?? `PLT ${id.toUpperCase()}`,
    vehicleModel: 'Isuzu',
    driverName: null,
    garageLocation: 'Main',
    priority: 'MEDIUM',
    dueAt: null,
    issueDescription: 'Repair',
    updatedAt: iso('2026-12-08T10:00:00'),
    closedAt: null,
    issues: [
      {
        id: `${id}-i1`,
        description: 'Brake repair',
        categoryName: null,
        knowledgeEntry: null,
        steps: (over.steps ?? []).map((s, idx) => ({
          id: s.id,
          position: idx + 1,
          text: s.text ?? `Step ${idx + 1}`,
          checkedAt: s.checkedAt,
          checkedByEmail: s.checkedByEmail,
          checkedByMe: s.checkedByMe,
        })),
        resolutionNote: null,
        hoursSpent: null,
        followedKnownFix: null,
        resolvedAt: null,
      },
    ],
    mechanics: [{ id: 'm1', name: 'Tech 1' }],
    moves: [],
    workStartedAt: status === 'IN_PROGRESS' ? iso('2026-12-08T08:00:00') : null,
  };
  if (!over.noTimeLog) {
    base.timeLog = {
      asOf: iso('2026-12-08T10:00:00'),
      entries,
      totals: {
        allSeconds: entries.filter((e) => !e.marks.removed).reduce((s, e) => s + e.seconds, 0),
        perPerson: [
          {
            mechanicId: 'm1',
            name: 'Tech 1',
            isMe: true,
            seconds: mineSeconds,
            running: Boolean(running),
            runningSince: running?.startedAt ?? null,
            lastEndedAt: over.lastEndedAt ?? mine.filter((e) => e.endedAt).at(-1)?.endedAt ?? null,
          },
        ],
      },
      mineSeconds,
      myRunningEntryId: running?.id ?? null,
      can: { clock: over.canClock ?? status === 'IN_PROGRESS', manage: false },
      rules: over.rules ?? DEFAULT_RULES,
    };
  }
  return base;
}

describe('Manila formatting and duration rules', () => {
  it('formats durations with minutes rounded down and hides Today at zero', () => {
    expect(formatDuration(0)).toBe('0 m');
    expect(formatDuration(59)).toBe('0 m');
    expect(formatDuration(35 * 60)).toBe('35 m');
    expect(formatDuration(4 * 3600)).toBe('4 h');
    expect(formatDuration(3600 + 5 * 60 + 59)).toBe('1 h 05 m');
    expect(todayDurationLabel(0)).toBeNull();
    expect(todayDurationLabel(59)).toBeNull();
    expect(todayDurationLabel(5 * 3600 + 40 * 60)).toBe('Today 5 h 40 m');
  });

  it('formats Asia/Manila HH:MM regardless of host timezone', () => {
    // 01:40 UTC = 09:40 Manila; 16:05 UTC = 00:05 next day Manila
    expect(formatManilaTime('2026-12-08T01:40:00.000Z')).toBe('09:40');
    expect(formatManilaTime('2026-12-08T16:05:00.000Z')).toBe('00:05');
    expect(formatTrimmedNote([{ from: '2026-12-08T02:00:00.000Z', to: '2026-12-08T02:20:00.000Z' }])).toBe(
      'Trimmed 10:00 to 10:20: you already had time logged then',
    );
  });
});

describe('computeMyClock: pure clock state across cached tickets and waiting rows (Part 2.1)', () => {
  it("computes today's total across Manila midnight (clips overnight entry at 00:00 Manila)", () => {
    // Yesterday 09:00-17:00 Manila (0 today) + overnight 23:30 Dec 7 to 00:45 Dec 8 Manila (45 m today)
    // + running from 00:50 to 01:20 Dec 8 Manila (30 m today) = 75 m (4500 s) today.
    // Note: 01:20 Dec 8 Manila is 17:20 Dec 7 UTC!
    const t1 = ticket('t1', {
      entries: [
        entry('e-yday', iso('2026-12-07T09:00:00'), iso('2026-12-07T17:00:00')),
        entry('e-overnight', iso('2026-12-07T23:30:00'), iso('2026-12-08T00:45:00')),
        entry('e-now', iso('2026-12-08T00:50:00'), null),
      ],
    });
    const state = computeMyClock([t1], [], mnl('2026-12-08T01:20:00'));
    expect(state.running?.ticketId).toBe('t1');
    expect(state.todaySeconds).toBe(45 * 60 + 30 * 60);
    expect(todayDurationLabel(state.todaySeconds)).toBe('Today 1 h 15 m');
  });

  it("keeps an ended entry's end past the shift end: a chief's correction is not cut (AC-27)", () => {
    const t1 = ticket('t1', { entries: [entry('e1', iso('2026-12-08T15:00:00'), iso('2026-12-08T18:30:00'))] });
    const state = computeMyClock([t1], [], mnl('2026-12-08T19:00:00'));
    expect(state.todaySeconds).toBe(3.5 * 3600);
    expect(state.lastEndedAtMs).toBe(mnl('2026-12-08T18:30:00').getTime());
    expect(effectiveTicketEntries(t1, [], mnl('2026-12-08T19:00:00'))[0]?.endedAt).toEqual(mnl('2026-12-08T18:30:00'));
  });

  it('a running clock in the today answer goes once a later ticket read no longer holds it', () => {
    const today = {
      data: { seconds: 0, running: { entryId: 'gone', ticketId: 't1', plate: 'PLT T1', startedAt: iso('2026-12-08T10:00:00') } },
      fetchedAt: iso('2026-12-08T10:00:10'),
    };
    const readAt = (asOf: string) => {
      const t1 = ticket('t1');
      return { ...t1, timeLog: { ...t1.timeLog!, asOf } };
    };
    const now = mnl('2026-12-08T10:05:00');
    expect(computeMyClock([readAt(iso('2026-12-08T09:00:00'))], [], now, today).running?.entryId).toBe('gone');
    expect(computeMyClock([readAt(iso('2026-12-08T10:01:00'))], [], now, today).running).toBeNull();
  });

  it('caps a running clock at shift end while offline, and at start + 3 h for overtime (AC-17)', () => {
    // Started 15:00 Manila, shift end 17:00 Manila; at 18:30 offline it is capped at 17:00 (2 h) and stopped
    const t1 = ticket('t1', {
      entries: [entry('e1', iso('2026-12-08T15:00:00'), null)],
    });
    const afterShift = computeMyClock([t1], [], mnl('2026-12-08T18:30:00'));
    expect(afterShift.running).toBeNull();
    expect(afterShift.todaySeconds).toBe(2 * 3600);
    expect(afterShift.perTicketSeconds['t1']).toBe(2 * 3600);

    // Started 18:00 Manila (after 17:00 shift end) -> overtime cap 21:00 Manila
    const t2 = ticket('t2', {
      entries: [entry('e2', iso('2026-12-08T18:00:00'), null)],
    });
    expect(entryCapMs(mnl('2026-12-08T18:00:00').getTime(), DEFAULT_RULES)).toBe(mnl('2026-12-08T21:00:00').getTime());
    const duringOt = computeMyClock([t2], [], mnl('2026-12-08T20:00:00'));
    expect(duringOt.running?.ticketId).toBe('t2');
    expect(duringOt.todaySeconds).toBe(2 * 3600);
    const afterOt = computeMyClock([t2], [], mnl('2026-12-08T22:00:00'));
    expect(afterOt.running).toBeNull();
    expect(afterOt.todaySeconds).toBe(3 * 3600);
  });

  it('sorts by the times in the rows, not ticket read order, and keeps at most one clock running', () => {
    const tA = ticket('tA', { plate: 'AAA 1111' });
    const tB = ticket('tB', { plate: 'BBB 2222' });
    // Even if tB's start row appears before tA's in the array, tB started later (10:00 vs 09:00)
    const rows = [
      waitRow('time.start', 'tB', { entryId: 'eB', at: iso('2026-12-08T10:00:00'), source: 'PHONE' }),
      waitRow('time.start', 'tA', { entryId: 'eA', at: iso('2026-12-08T09:00:00'), source: 'PHONE' }),
    ];
    // Read in both orders: [tA, tB] and [tB, tA] must give the exact same answer
    const one = computeMyClock([tA, tB], rows, mnl('2026-12-08T10:30:00'));
    const two = computeMyClock([tB, tA], rows, mnl('2026-12-08T10:30:00'));
    expect(one.running).toMatchObject({ ticketId: 'tB', entryId: 'eB', plate: 'BBB 2222' });
    expect(two.running).toMatchObject({ ticketId: 'tB', entryId: 'eB', plate: 'BBB 2222' });
    // tA ran 09:00->10:00 (1 h), tB ran 10:00->10:30 (30 m)
    expect(one.perTicketSeconds['tA']).toBe(3600);
    expect(one.perTicketSeconds['tB']).toBe(1800);
    expect(one.todaySeconds).toBe(5400);
  });

  it('handles a cached ticket from before this update (no timeLog): no clock shown, no crash', () => {
    const legacy = ticket('legacy', { noTimeLog: true });
    const state = computeMyClock([legacy], [], mnl('2026-12-08T10:00:00'));
    expect(state.running).toBeNull();
    expect(state.todaySeconds).toBe(0);
    expect(canClockOnTicket(legacy, [], state)).toBe(false);
    expect(
      forgottenClockOffer({
        ticket: legacy,
        clock: state,
        waitingRows: [],
        now: mnl('2026-12-08T10:00:00'),
      }),
    ).toBeNull();
  });
});

describe('AC-18 forgotten clock offer: every branch (Part 3)', () => {
  const NOW = mnl('2026-12-08T10:30:00');

  it('offers today shift start when nothing happened yet and shift start is within backdate window', () => {
    // Now 08:30, shift start 07:00 (90 m ago <= 120 m backdateMax) -> From 07:00
    const t = ticket('t1');
    const clock = computeMyClock([t], [], mnl('2026-12-08T08:30:00'));
    const offer = forgottenClockOffer({ ticket: t, clock, waitingRows: [], now: mnl('2026-12-08T08:30:00') });
    expect(offer).toEqual({
      kind: 'backdate',
      fromIso: iso('2026-12-08T07:00:00'),
      timeText: '07:00',
      title: "Your clock isn't running. Start it from 07:00?",
    });
  });

  it('offers now minus backdateMaxMinutes when shift start is earlier than the window', () => {
    // Now 10:30, shift start 07:00, backdateMax 120 -> 08:30 wins over 07:00
    const t = ticket('t1');
    const clock = computeMyClock([t], [], NOW);
    const offer = forgottenClockOffer({ ticket: t, clock, waitingRows: [], now: NOW });
    expect(offer).toEqual({
      kind: 'backdate',
      fromIso: iso('2026-12-08T08:30:00'),
      timeText: '08:30',
      title: "Your clock isn't running. Start it from 08:30?",
    });
  });

  it('offers your last tick on this ticket today when it is the latest (ignoring the step just ticked and other people)', () => {
    const t = ticket('t1', {
      steps: [
        { id: 's1', checkedAt: iso('2026-12-08T09:40:00'), checkedByEmail: 'me@shop.test' },
        { id: 's2', checkedAt: iso('2026-12-08T10:20:00'), checkedByEmail: 'other@shop.test' },
        { id: 's3', checkedAt: iso('2026-12-08T10:30:00'), checkedByEmail: 'me@shop.test' },
      ],
    });
    const clock = computeMyClock([t], [], NOW);
    const offer = forgottenClockOffer({
      ticket: t,
      clock,
      waitingRows: [],
      now: NOW,
      justTickedStepId: 's3',
      myEmail: 'me@shop.test',
    });
    expect(offer).toEqual({
      kind: 'backdate',
      fromIso: iso('2026-12-08T09:40:00'),
      timeText: '09:40',
      title: "Your clock isn't running. Start it from 09:40?",
    });
  });

  it('offers the end of your last entry on this ticket today when latest', () => {
    const t = ticket('t1', {
      entries: [entry('e1', iso('2026-12-08T08:00:00'), iso('2026-12-08T09:50:00'))],
      steps: [{ id: 's1', checkedAt: iso('2026-12-08T09:10:00'), checkedByMe: true }],
    });
    const clock = computeMyClock([t], [], NOW);
    const offer = forgottenClockOffer({ ticket: t, clock, waitingRows: [], now: NOW });
    expect(offer).toMatchObject({ kind: 'backdate', timeText: '09:50' });
  });

  it('offers the end of your last entry on ANY other ticket when latest', () => {
    const t1 = ticket('t1', {
      entries: [entry('e1', iso('2026-12-08T08:00:00'), iso('2026-12-08T09:15:00'))],
    });
    const t2 = ticket('t2', {
      entries: [entry('e2', iso('2026-12-08T09:20:00'), iso('2026-12-08T10:05:00'))],
    });
    const clock = computeMyClock([t1, t2], [], NOW);
    const offer = forgottenClockOffer({ ticket: t1, clock, waitingRows: [], now: NOW });
    expect(offer).toMatchObject({ kind: 'backdate', timeText: '10:05' });
  });

  it('shows only Start now when the offered time is within a minute of now (or before shift start)', () => {
    const t = ticket('t1', {
      entries: [entry('e1', iso('2026-12-08T10:00:00'), iso('2026-12-08T10:29:30'))],
    });
    const clock = computeMyClock([t], [], NOW);
    expect(forgottenClockOffer({ ticket: t, clock, waitingRows: [], now: NOW })).toEqual({
      kind: 'now_only',
      title: "Your clock isn't running. Start it now?",
    });

    // Exactly 60 seconds ago is within a minute
    const tExact = ticket('t2', {
      entries: [entry('e2', iso('2026-12-08T10:00:00'), iso('2026-12-08T10:29:00'))],
    });
    const clockExact = computeMyClock([tExact], [], NOW);
    expect(forgottenClockOffer({ ticket: tExact, clock: clockExact, waitingRows: [], now: NOW })?.kind).toBe('now_only');

    // Before today's shift start (06:30 Manila, shift starts 07:00) -> clamped to now -> now_only
    const earlyNow = mnl('2026-12-08T06:30:00');
    const tEarly = ticket('t3');
    const clockEarly = computeMyClock([tEarly], [], earlyNow);
    expect(forgottenClockOffer({ ticket: tEarly, clock: clockEarly, waitingRows: [], now: earlyNow })?.kind).toBe('now_only');
  });

  it('returns null when clock is already running, ticket is not In progress, or snoozed for 30 minutes', () => {
    const runningTicket = ticket('t1', {
      entries: [entry('e1', iso('2026-12-08T09:00:00'), null)],
    });
    const runningClock = computeMyClock([runningTicket], [], NOW);
    expect(forgottenClockOffer({ ticket: runningTicket, clock: runningClock, waitingRows: [], now: NOW })).toBeNull();

    const assignedTicket = ticket('t2', { status: 'ASSIGNED' });
    const stoppedClock = computeMyClock([assignedTicket], [], NOW);
    expect(forgottenClockOffer({ ticket: assignedTicket, clock: stoppedClock, waitingRows: [], now: NOW })).toBeNull();

    // Snoozed for 30 minutes
    const t3 = ticket('t3');
    const clock3 = computeMyClock([t3], [], NOW);
    expect(
      forgottenClockOffer({
        ticket: t3,
        clock: clock3,
        waitingRows: [],
        now: NOW,
        snoozedUntilMs: NOW.getTime() + 10 * 60_000,
      }),
    ).toBeNull();
    // After snooze expires it offers again
    expect(
      forgottenClockOffer({
        ticket: t3,
        clock: clock3,
        waitingRows: [],
        now: NOW,
        snoozedUntilMs: NOW.getTime() - 1,
      })?.kind,
    ).toBe('backdate');
  });
});

describe('AC-25 verifyChecks wording and formatting (Part 4.2)', () => {
  it('formats all known flags, ignores unknown flags, and builds the comma-separated hours line', () => {
    const issueCheck = {
      issueId: 'i1',
      flags: ['OVER_USUAL', 'TYPED_MORE', 'STEPS_NOT_TICKED', 'FUTURE_UNKNOWN_FLAG'],
      stepsTotal: 5,
      stepsUnticked: 2,
      firstUntickedStep: 'Torque lug nuts',
      hasFixNote: true,
      loggedHours: 4.25,
      usualHours: 2.5,
      enteredHours: 4.25,
    };
    expect(flagLabel('OVER_USUAL', issueCheck)).toBe('Over usual time');
    expect(flagLabel('UNDER_USUAL', issueCheck)).toBe('Under usual time');
    expect(flagLabel('TYPED_MORE', issueCheck)).toBe('Typed more than logged');
    expect(flagLabel('TYPED_LESS', issueCheck)).toBe('Typed less than logged');
    expect(flagLabel('NO_TIME_LOGGED', issueCheck)).toBe('No time logged');
    expect(flagLabel('NO_FIX_NOTE', issueCheck)).toBe('No fix note');
    expect(flagLabel('NO_AFTER_PHOTO')).toBe('No After photo');
    expect(flagLabel('STEPS_NOT_TICKED', issueCheck)).toBe('2 of 5 steps not ticked');
    expect(flagLabel('FUTURE_UNKNOWN_FLAG', issueCheck)).toBeNull();

    expect(checksHeading(0)).toEqual({ count: null, text: 'Nothing to look at' });
    expect(checksHeading(1)).toEqual({ count: '1', text: 'thing to look at' });
    expect(checksHeading(3)).toEqual({ count: '3', text: 'things to look at' });

    expect(verifyHoursLine(issueCheck)).toBe('Logged 4 h 15 m, usual 2 h 30 m, typed 4 h 15 m');
    expect(verifyHoursLine({ loggedHours: 2, usualHours: null, enteredHours: 2 })).toBe('Logged 2 h, typed 2 h');
    expect(verifyHoursLine({ loggedHours: 0.5, usualHours: null, enteredHours: null })).toBe('Logged 30 m');
    expect(verifyHoursLine({ loggedHours: null, usualHours: null, enteredHours: null })).toBeNull();

    expect(usualTimeBarShare(2.5, 2.5)).toBe(0.5);
    expect(usualTimeBarShare(6, 2.5)).toBe(1);
    expect(usualTimeBarShare(2, null)).toBeNull();

    expect(checksFor({ count: 1, flags: [], afterPhotoCount: 1, issues: [issueCheck] }, 'i1')).toBe(issueCheck);
    expect(checksFor(undefined, 'i1')).toBeNull();
  });
});

describe('timelog.auto_stopped push and group (Part 4.3)', () => {
  it('routes a timelog.auto_stopped push to its ticket and places it in Your work', () => {
    expect(
      vrmsPushData({
        system: 'vrms',
        notificationId: 'n-auto',
        ticketId: 't-42',
        type: 'timelog.auto_stopped',
      }),
    ).toEqual({ notificationId: 'n-auto', ticketId: 't-42' });

    expect(vrmsEventName('timelog.auto_stopped')).toBe('Clock stopped');

    const pref: NotificationPreference = {
      type: 'timelog.auto_stopped',
      label: 'Your clock stopped automatically',
      group: 'Your work',
      bell: true,
      bellLocked: 'none',
      email: false,
      emailDefault: false,
      push: { value: true, default: true },
      customized: false,
    };
    const grouped = groupPreferences([pref]);
    expect(grouped).toEqual([{ group: 'Your work', types: [pref] }]);
  });
});

describe('Spec 0049, AC-22: hold rows and the clock', () => {
  const now = mnl('2026-12-08T11:00:00');
  const running = () => ticket('t1', { entries: [entry('e-run', iso('2026-12-08T09:00:00'), null)] });

  it('a queued hold stops the running clock at its time and the held ticket shows no clock', () => {
    const hold = waitRow('hold.start', 't1', { reasonId: 'r', expectedAt: iso('2026-12-10T08:00:00'), parts: [], clockAt: iso('2026-12-08T10:00:00') });
    const state = computeMyClock([running()], [hold], now);
    expect(state.running).toBeNull();
    expect(state.perTicketSeconds.t1).toBe(3600);
    expect(canClockOnTicket({ ...running(), status: 'ON_HOLD' }, [hold], state)).toBe(false);
  });

  it('a queued resume starts the clock at once, with its entry id', () => {
    const held = ticket('t1', { status: 'ON_HOLD', entries: [entry('e-old', iso('2026-12-08T08:00:00'), iso('2026-12-08T09:00:00'))] });
    const resume = waitRow('hold.resume', 't1', { clockEntryId: 'e-new', clockAt: iso('2026-12-08T10:30:00'), clockSource: 'PHONE' });
    const state = computeMyClock([held], [resume], now);
    expect(state.running?.entryId).toBe('e-new');
    expect(state.running?.ticketId).toBe('t1');
    expect(canClockOnTicket({ ...held, status: 'IN_PROGRESS', timeLog: { ...held.timeLog!, can: { clock: false, manage: false } } }, [resume], { running: null })).toBe(true);
    expect(effectiveTicketEntries(held, [resume], now).some((one) => one.startedAt.getTime() === Date.parse(iso('2026-12-08T10:30:00')))).toBe(true);
  });
});
