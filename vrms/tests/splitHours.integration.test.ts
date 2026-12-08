// Spec 0039, AC-21, AC-22 and AC-23: the send fill cases (shared with the backend),
// offline waiting rows counting toward the prefill, and saved-hours precedence.
import { quarterHours, splitSeconds, suggestedHours, type SplitIssue } from '../logic/splitHours';
import { startSendForm } from '../logic/forms';
import { effectiveTicketEntries } from '../logic/timeLog';
import type { OutboxRow } from '../sync/replayRules';
import type { TicketDetail } from '../types';

const at = (time: string) => new Date(`2026-12-08T${time}:00+08:00`);
const NOW = at('12:00');
const entry = (from: string, to: string | null) => ({
  startedAt: at(from),
  endedAt: to ? at(to) : null,
  removedAt: null,
});
const issue = (id: string, ...ticks: (string | null)[]): SplitIssue => ({
  id,
  steps: ticks.map((t) => ({ checkedAt: t ? at(t) : null })),
});
const hours = (...args: Parameters<typeof suggestedHours>) =>
  suggestedHours(...args).map((s) => s.hours);

describe('the send fill (AC-22, AC-23)', () => {
  const ticked = [issue('1', '09:30'), issue('2', '10:15')];

  it('gives each moment to the first tick after it, the rest to the last tick', () => {
    expect(hours([entry('09:00', '10:30')], ticked, NOW)).toEqual([0.5, 1]);
  });

  it('adds up everyone', () => {
    const both = [entry('09:00', '10:30'), entry('09:00', '10:30')];
    expect(hours(both, ticked, NOW)).toEqual([1, 2]);
  });

  it('splits evenly when an issue has no ticked step', () => {
    expect(
      hours(
        [entry('09:00', '11:00')],
        [issue('1', '09:30'), issue('2', null)],
        NOW,
      ),
    ).toEqual([1, 1]);
  });

  it('gives one issue everything, a running clock counted to now', () => {
    expect(hours([entry('09:00', null)], [issue('1')], NOW)).toEqual([3]);
  });

  it('leaves out removed entries, and fills nothing with nothing logged', () => {
    expect(
      hours(
        [{ ...entry('09:00', '10:00'), removedAt: NOW }],
        [issue('1')],
        NOW,
      ),
    ).toEqual([]);
    expect(splitSeconds([], [issue('1')], NOW).get('1')).toBe(0);
  });

  it('rounds to the nearest quarter, at least one for any time, at most 200', () => {
    expect(quarterHours(0)).toBe(0);
    expect(quarterHours(60)).toBe(0.25);
    expect(quarterHours(3600 + 8 * 60)).toBe(1.25);
    expect(quarterHours(3600 + 7 * 60)).toBe(1);
    expect(quarterHours(900 * 3600)).toBe(200);
  });
});

describe('phone send prefill with waiting rows and saved hours precedence (Part 4.1)', () => {
  it('includes waiting time.start / time.pause rows and all mechanics in effectiveTicketEntries', () => {
    const detail = {
      id: 't1',
      status: 'IN_PROGRESS',
      issues: [{ id: 'i1', steps: [{ id: 's1', checkedAt: at('10:00').toISOString() }] }],
      timeLog: {
        asOf: at('10:00').toISOString(),
        entries: [
          {
            id: 'e-other',
            mechanicId: 'm2',
            mechanicName: 'Tech 2',
            startedAt: at('09:00').toISOString(),
            endedAt: at('10:00').toISOString(),
            seconds: 3600,
            startSource: 'PHONE',
            endSource: 'PHONE',
            endReason: 'PAUSE',
            marks: { web: false, offline: false, adjusted: false, backdated: false, autoStoppedAt: null, corrected: null, removed: null },
          },
        ],
        totals: { allSeconds: 3600, perPerson: [] },
        mineSeconds: 0,
        myRunningEntryId: null,
        can: { clock: true, manage: false },
        rules: { shiftStartMinutes: 420, shiftEndMinutes: 1020, backdateMaxMinutes: 120 },
      },
    } as unknown as TicketDetail;

    const waiting: OutboxRow[] = [
      {
        id: 'r1',
        system: 'vrms',
        owner_user_id: 'u1',
        kind: 'time.start',
        target_id: 't1',
        payload: JSON.stringify({ entryId: 'e-me', at: at('10:00').toISOString(), source: 'PHONE' }),
        base_status: null,
        file_path: null,
        state: 'waiting',
        attempts: 0,
        next_try_at: at('10:00').toISOString(),
        last_error: null,
        created_at: at('10:00').toISOString(),
        updated_at: at('10:00').toISOString(),
      },
    ];

    const entries = effectiveTicketEntries(detail, waiting, at('11:30'));
    // Tech 2: 1 h + Tech 1 waiting running 10:00 -> 11:30 (1.5 h) = 2.5 h
    expect(suggestedHours(entries, [issue('i1')], at('11:30'))).toEqual([{ issueId: 'i1', hours: 2.5 }]);
  });

  it('returns empty entries when a pre-update cached ticket has no timeLog', () => {
    const legacy = { id: 't1', status: 'IN_PROGRESS', issues: [] } as unknown as TicketDetail;
    expect(effectiveTicketEntries(legacy, [], NOW)).toEqual([]);
  });

  it('lets saved hoursSpent always win over suggested hours', () => {
    const emptyIssue = { steps: [], resolutionNote: null, hoursSpent: null, followedKnownFix: null };
    expect(startSendForm(emptyIssue, 2.5).hours).toBe(2.5);
    expect(startSendForm(emptyIssue, null).hours).toBeNull();

    const savedIssue = { steps: [], resolutionNote: 'Fixed', hoursSpent: 1.75, followedKnownFix: false };
    expect(startSendForm(savedIssue, 2.5).hours).toBe(1.75);
  });
});
