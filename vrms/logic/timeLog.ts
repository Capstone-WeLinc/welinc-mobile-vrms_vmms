import type {
  TicketDetail,
  TicketTimeLog,
  TicketView,
  TimeLogEntry,
  TimeLogRules,
  TimeMeTodayResponse,
  TimePauseResponse,
  TimeStartResponse,
  TimeTrimRange,
} from '../types';
import type { MovePayload, OutboxRow, StepPayload, TimePausePayload, TimeStartPayload } from '../sync/replayRules';
import type { SplitEntry } from './splitHours';

// Spec 0039: Manila time helpers, pure clock state from cached tickets + waiting rows,
// AC-17 offline cap, AC-18 forgotten-clock calculation, AC-22/23 effective entries and cache patches.

export const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_SHIFT_START_MINUTES = 7 * 60;
export const DEFAULT_SHIFT_END_MINUTES = 17 * 60;
export const DEFAULT_BACKDATE_MAX_MINUTES = 120;
export const DEFAULT_OVERTIME_MAX_HOURS = 3;
export const NUDGE_SNOOZE_MS = 30 * 60_000;

export type ManilaParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** UTC epoch ms corresponding to 00:00:00.000 Asia/Manila of this calendar day. */
  dayStartUtcMs: number;
};

/** Breaks a UTC epoch ms into Asia/Manila (fixed UTC+8) calendar parts, independent of phone TZ. */
export function manilaParts(ms: number): ManilaParts {
  const shifted = new Date(ms + MANILA_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const dayStartUtcMs = Date.UTC(year, month, day) - MANILA_OFFSET_MS;
  return { year, month, day, hour, minute, dayStartUtcMs };
}

/** "09:40", "17:00" in Asia/Manila whatever the phone's time zone. */
export function formatManilaTime(value: string | Date | number): string {
  const ms = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(ms)) return '';
  const { hour, minute } = manilaParts(ms);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** "1 h 05 m", "35 m", "4 h", minutes rounded down (AC-1). */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} m`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${String(minutes).padStart(2, '0')} m`;
}

/** Hours (e.g. 4.25) formatted as "4 h 15 m". */
export function formatHoursDuration(hours: number): string {
  return formatDuration(Math.round(Math.max(0, hours) * 3600));
}

/** Repairs header: "Today 5 h 40 m", hidden at zero (AC-16). */
export function todayDurationLabel(seconds: number): string | null {
  if (Math.floor(Math.max(0, seconds) / 60) <= 0) return null;
  return `Today ${formatDuration(seconds)}`;
}

/** AC-12: "Trimmed 10:00 to 10:20: you already had time logged then" (Manila HH:MM). */
export function formatTrimmedNote(trimmed: TimeTrimRange[]): string {
  const ranges = trimmed.map((range) => `${formatManilaTime(range.from)} to ${formatManilaTime(range.to)}`).join(', ');
  return `Trimmed ${ranges}: you already had time logged then`;
}

/**
 * AC-17: an entry started before that Manila day's shift end caps at that shift end;
 * an entry started at or after shift end caps at start + overtimeMaxHours (default 3 h).
 */
export function entryCapMs(startedAtMs: number, rules?: Partial<TimeLogRules> | null): number {
  const shiftEndMinutes = rules?.shiftEndMinutes ?? DEFAULT_SHIFT_END_MINUTES;
  const overtimeMaxHours = rules?.overtimeMaxHours ?? DEFAULT_OVERTIME_MAX_HOURS;
  const { dayStartUtcMs } = manilaParts(startedAtMs);
  const shiftEndMs = dayStartUtcMs + shiftEndMinutes * 60_000;
  if (startedAtMs < shiftEndMs) return shiftEndMs;
  return startedAtMs + overtimeMaxHours * 3_600_000;
}

/** Identifies the signed-in mechanic's id from a ticket's timeLog, if present. */
export function myMechanicIdOf(timeLog: TicketTimeLog | undefined): string | null {
  if (!timeLog) return null;
  const me = timeLog.totals.perPerson.find((p) => p.isMe);
  if (me) return me.mechanicId;
  if (timeLog.myRunningEntryId) {
    const running = timeLog.entries.find((e) => e.id === timeLog.myRunningEntryId);
    if (running) return running.mechanicId;
  }
  return null;
}

type WaitingRowLike = Pick<OutboxRow, 'id' | 'kind' | 'target_id' | 'payload' | 'state' | 'created_at'>;

export type ServerTodaySnapshot = {
  data: TimeMeTodayResponse;
  /** The server's time of the answer, so it compares with a ticket's `timeLog.asOf`. */
  fetchedAt: string;
};

export type RunningClock = {
  entryId: string;
  ticketId: string;
  plate: string;
  startedAt: string;
  /** My total seconds on this running ticket (all my entries on it, running included). */
  ticketSeconds: number;
  /** Seconds of the currently running entry alone. */
  entrySeconds: number;
};

export type ResolvedMyEntry = {
  id: string;
  ticketId: string;
  plate: string;
  startedAtMs: number;
  endedAtMs: number | null;
  rules: TimeLogRules | null;
};

export type MyClockState = {
  running: RunningClock | null;
  todaySeconds: number;
  perTicketSeconds: Record<string, number>;
  myEntries: ResolvedMyEntry[];
  /** Latest endedAt of any entry of mine across all tickets (includes perPerson.lastEndedAt). */
  lastEndedAtMs: number | null;
};

type ClockEvent =
  | { kind: 'start'; atMs: number; createdMs: number; rowId: string; ticketId: string; entryId: string }
  | { kind: 'pause'; atMs: number; createdMs: number; rowId: string; ticketId: string; entryId: string }
  | { kind: 'stop_ticket'; atMs: number; createdMs: number; rowId: string; ticketId: string };

function parseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function effectiveEntryEndMs(entry: ResolvedMyEntry, nowMs: number): number {
  // An ended entry keeps its end: a chief's correction (AC-27) may pass the shift end
  return entry.endedAtMs ?? Math.min(nowMs, entryCapMs(entry.startedAtMs, entry.rules));
}

function manilaTodayOverlapSeconds(entries: Iterable<ResolvedMyEntry>, nowMs: number): number {
  const { dayStartUtcMs } = manilaParts(nowMs);
  const dayEndUtcMs = dayStartUtcMs + DAY_MS;
  const upper = Math.min(dayEndUtcMs, nowMs);
  let totalMs = 0;
  for (const entry of entries) {
    const start = Math.max(entry.startedAtMs, dayStartUtcMs);
    const end = Math.min(effectiveEntryEndMs(entry, nowMs), upper);
    if (end > start) totalMs += end - start;
  }
  return totalMs / 1000;
}

/**
 * Spec 0039, Part 2.1: works out the mechanic's clock state from all cached tickets plus all
 * waiting outbox rows (and optional `/vrms/time/me/today` snapshot). At most one clock runs,
 * sorted by the times in the rows, with offline shift-end capping (AC-17).
 */
export function computeMyClock(
  tickets: readonly (TicketView | TicketDetail)[],
  waitingRows: readonly WaitingRowLike[],
  now: Date = new Date(),
  serverSnapshot?: ServerTodaySnapshot | null,
): MyClockState {
  const nowMs = now.getTime();
  const plateByTicket = new Map<string, string>();
  const rulesByTicket = new Map<string, TimeLogRules>();
  const entries = new Map<string, ResolvedMyEntry>();
  let lastEndedAtMs: number | null = null;

  const rememberEnd = (ms: number | null) => {
    if (ms !== null && !Number.isNaN(ms) && ms <= nowMs) {
      if (lastEndedAtMs === null || ms > lastEndedAtMs) lastEndedAtMs = ms;
    }
  };

  // Track which entryIds were touched by waiting rows so a stale serverSnapshot doesn't override them
  const pendingRows = waitingRows.filter((row) => row.state !== 'not_applied');
  const waitingEntryIds = new Set<string>();
  const events: ClockEvent[] = [];

  for (const row of pendingRows) {
    const createdMs = Date.parse(row.created_at);
    if (row.kind === 'time.start') {
      const payload = parseJson<TimeStartPayload>(row.payload);
      if (!payload?.entryId || !payload.at) continue;
      const atMs = Date.parse(payload.at);
      if (Number.isNaN(atMs)) continue;
      waitingEntryIds.add(payload.entryId);
      events.push({ kind: 'start', atMs, createdMs, rowId: row.id, ticketId: row.target_id, entryId: payload.entryId });
    } else if (row.kind === 'time.pause') {
      const payload = parseJson<TimePausePayload>(row.payload);
      if (!payload?.entryId || !payload.at) continue;
      const atMs = Date.parse(payload.at);
      if (Number.isNaN(atMs)) continue;
      waitingEntryIds.add(payload.entryId);
      events.push({ kind: 'pause', atMs, createdMs, rowId: row.id, ticketId: row.target_id, entryId: payload.entryId });
    } else if (row.kind === 'ticket.status') {
      const payload = parseJson<MovePayload>(row.payload);
      if (!payload) continue;
      if (payload.status === 'IN_PROGRESS' && typeof payload.clockEntryId === 'string' && typeof payload.clockAt === 'string') {
        const atMs = Date.parse(payload.clockAt);
        if (Number.isNaN(atMs)) continue;
        waitingEntryIds.add(payload.clockEntryId);
        events.push({
          kind: 'start',
          atMs,
          createdMs,
          rowId: row.id,
          ticketId: row.target_id,
          entryId: payload.clockEntryId,
        });
      } else if (payload.status !== 'IN_PROGRESS') {
        const rawAt = typeof payload.clockAt === 'string' ? payload.clockAt : row.created_at;
        const atMs = Date.parse(rawAt);
        if (Number.isNaN(atMs)) continue;
        events.push({ kind: 'stop_ticket', atMs, createdMs, rowId: row.id, ticketId: row.target_id });
      }
    }
  }

  const snapshotFetchedMs = serverSnapshot ? Date.parse(serverSnapshot.fetchedAt) : NaN;
  const hasFreshNullServerRunning = Boolean(serverSnapshot && !serverSnapshot.data.running && !Number.isNaN(snapshotFetchedMs));

  // 1. Gather base entries from cached tickets that carry `timeLog`
  for (const ticket of tickets) {
    plateByTicket.set(ticket.id, ticket.vehiclePlate);
    const detail = ticket as TicketDetail;
    const tl = detail.timeLog;
    if (!tl) continue;
    rulesByTicket.set(ticket.id, tl.rules);
    const me = tl.totals.perPerson.find((p) => p.isMe);
    if (me?.lastEndedAt) rememberEnd(Date.parse(me.lastEndedAt));
    const myId = myMechanicIdOf(tl);
    const asOfMs = Date.parse(tl.asOf);
    for (const entry of tl.entries) {
      if (entry.marks?.removed) continue;
      const isMine = (myId !== null && entry.mechanicId === myId) || entry.id === tl.myRunningEntryId;
      if (!isMine) continue;
      const startedAtMs = Date.parse(entry.startedAt);
      if (Number.isNaN(startedAtMs)) continue;
      let endedAtMs = entry.endedAt ? Date.parse(entry.endedAt) : null;
      if (endedAtMs !== null && Number.isNaN(endedAtMs)) endedAtMs = null;
      // If /vrms/time/me/today is newer than this ticket's timeLog and says no clock runs,
      // treat this stale cached running entry as ended unless a waiting row belongs to it.
      if (
        endedAtMs === null &&
        hasFreshNullServerRunning &&
        !waitingEntryIds.has(entry.id) &&
        !Number.isNaN(asOfMs) &&
        snapshotFetchedMs > asOfMs
      ) {
        endedAtMs = Math.min(snapshotFetchedMs, entryCapMs(startedAtMs, tl.rules));
      }
      const existing = entries.get(entry.id);
      if (!existing || (existing.endedAtMs === null && endedAtMs !== null)) {
        entries.set(entry.id, {
          id: entry.id,
          ticketId: ticket.id,
          plate: ticket.vehiclePlate,
          startedAtMs,
          endedAtMs,
          rules: tl.rules,
        });
      }
    }
  }

  // Seed a web-started running clock reported by /vrms/time/me/today even if its detail isn't cached yet
  if (serverSnapshot?.data.running) {
    const r = serverSnapshot.data.running;
    plateByTicket.set(r.ticketId, r.plate);
    // A ticket read after the snapshot that no longer holds the entry: it was deleted or removed
    const readSince = tickets.some((ticket) => {
      const asOf = ticket.id === r.ticketId ? (ticket as TicketDetail).timeLog?.asOf : undefined;
      return asOf !== undefined && Date.parse(asOf) > snapshotFetchedMs;
    });
    if (!entries.has(r.entryId) && !readSince) {
      const startedAtMs = Date.parse(r.startedAt);
      if (!Number.isNaN(startedAtMs)) {
        entries.set(r.entryId, {
          id: r.entryId,
          ticketId: r.ticketId,
          plate: r.plate,
          startedAtMs,
          endedAtMs: null,
          rules: rulesByTicket.get(r.ticketId) ?? null,
        });
      }
    }
  }

  // Enforce at most one open base entry regardless of the order tickets were read from SQLite:
  // sort open base entries by startedAt ascending and close every earlier one at the next's start.
  const openBase = [...entries.values()]
    .filter((e) => e.endedAtMs === null)
    .sort((a, b) => a.startedAtMs - b.startedAtMs || a.id.localeCompare(b.id));
  for (let i = 0; i < openBase.length - 1; i += 1) {
    const earlier = openBase[i]!;
    const next = openBase[i + 1]!;
    earlier.endedAtMs = Math.min(entryCapMs(earlier.startedAtMs, earlier.rules), Math.max(earlier.startedAtMs, next.startedAtMs));
  }

  // Snapshot base today seconds at snapshotFetchedMs BEFORE waiting rows, to detect time on uncached tickets
  let extraServerSeconds = 0;
  if (
    serverSnapshot &&
    !Number.isNaN(snapshotFetchedMs) &&
    manilaParts(snapshotFetchedMs).dayStartUtcMs === manilaParts(nowMs).dayStartUtcMs
  ) {
    const cachedAtSnapshot = manilaTodayOverlapSeconds(entries.values(), snapshotFetchedMs);
    extraServerSeconds = Math.max(0, serverSnapshot.data.seconds - cachedAtSnapshot);
  }

  // 2. Sort waiting events by their own event time (not by ticket order).
  // At an identical timestamp (a switch queues pause + start at the same `at`), pause/stop runs first.
  const kindOrder = (kind: ClockEvent['kind']) => (kind === 'start' ? 1 : 0);
  events.sort(
    (a, b) =>
      a.atMs - b.atMs ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      a.createdMs - b.createdMs ||
      a.rowId.localeCompare(b.rowId),
  );

  // 3. Apply waiting events in chronological order
  for (const event of events) {
    if (event.kind === 'start') {
      // Stop any other running entry at this start time (one clock rule)
      for (const existing of entries.values()) {
        if (existing.id !== event.entryId && existing.endedAtMs === null) {
          const cap = entryCapMs(existing.startedAtMs, existing.rules);
          existing.endedAtMs = Math.min(cap, Math.max(existing.startedAtMs, event.atMs));
        }
      }
      if (!entries.has(event.entryId)) {
        entries.set(event.entryId, {
          id: event.entryId,
          ticketId: event.ticketId,
          plate: plateByTicket.get(event.ticketId) ?? '',
          startedAtMs: event.atMs,
          endedAtMs: null,
          rules: rulesByTicket.get(event.ticketId) ?? null,
        });
      }
    } else if (event.kind === 'pause') {
      const target = entries.get(event.entryId);
      if (target) {
        const cap = entryCapMs(target.startedAtMs, target.rules);
        const end = Math.min(event.atMs, cap);
        target.endedAtMs = target.endedAtMs === null ? end : Math.min(target.endedAtMs, end);
      }
    } else if (event.kind === 'stop_ticket') {
      for (const existing of entries.values()) {
        if (existing.ticketId === event.ticketId && existing.endedAtMs === null) {
          const cap = entryCapMs(existing.startedAtMs, existing.rules);
          existing.endedAtMs = Math.min(cap, Math.max(existing.startedAtMs, event.atMs));
        }
      }
    }
  }

  // 4. Cap any running entry at its shift end / overtime cap while offline (AC-17)
  let runningEntry: ResolvedMyEntry | null = null;
  for (const entry of entries.values()) {
    if (entry.endedAtMs === null) {
      const cap = entryCapMs(entry.startedAtMs, entry.rules);
      if (nowMs >= cap) {
        entry.endedAtMs = cap;
      } else if (!runningEntry || entry.startedAtMs > runningEntry.startedAtMs) {
        if (runningEntry) {
          runningEntry.endedAtMs = Math.min(
            entryCapMs(runningEntry.startedAtMs, runningEntry.rules),
            Math.max(runningEntry.startedAtMs, entry.startedAtMs),
          );
        }
        runningEntry = entry;
      } else {
        entry.endedAtMs = Math.min(cap, Math.max(entry.startedAtMs, runningEntry.startedAtMs));
      }
    }
  }

  // 5. Totals per ticket & today's total in Asia/Manila
  const perTicketSeconds: Record<string, number> = {};
  for (const entry of entries.values()) {
    const end = effectiveEntryEndMs(entry, nowMs);
    const sec = Math.max(0, (end - entry.startedAtMs) / 1000);
    perTicketSeconds[entry.ticketId] = (perTicketSeconds[entry.ticketId] ?? 0) + sec;
    if (entry.endedAtMs !== null) rememberEnd(entry.endedAtMs);
  }

  const running: RunningClock | null = runningEntry
    ? {
        entryId: runningEntry.id,
        ticketId: runningEntry.ticketId,
        plate: runningEntry.plate || plateByTicket.get(runningEntry.ticketId) || '',
        startedAt: new Date(runningEntry.startedAtMs).toISOString(),
        ticketSeconds: perTicketSeconds[runningEntry.ticketId] ?? 0,
        entrySeconds: Math.max(0, (effectiveEntryEndMs(runningEntry, nowMs) - runningEntry.startedAtMs) / 1000),
      }
    : null;

  const todaySeconds = manilaTodayOverlapSeconds(entries.values(), nowMs) + extraServerSeconds;

  return {
    running,
    todaySeconds,
    perTicketSeconds,
    myEntries: [...entries.values()],
    lastEndedAtMs,
  };
}

/**
 * Whether the clock control shows on a ticket (Part 2.2, 2.3 and pre-update backward compat).
 * Tickets cached before this update have no `timeLog`, so no clock shows.
 */
export function canClockOnTicket(
  ticket: TicketDetail | TicketView | null | undefined,
  waitingRows: readonly Pick<OutboxRow, 'kind' | 'payload' | 'state'>[],
  clock: Pick<MyClockState, 'running'>,
): boolean {
  if (!ticket) return false;
  const tl = (ticket as TicketDetail).timeLog;
  if (!tl) return false;
  if (clock.running?.ticketId === ticket.id) return true;
  if (ticket.status !== 'IN_PROGRESS') return false;
  if (tl.can.clock) return true;
  // Started work offline on this ticket: server hasn't refreshed can.clock yet
  return waitingRows.some((row) => {
    if (row.state === 'not_applied' || row.kind !== 'ticket.status') return false;
    const payload = parseJson<MovePayload>(row.payload);
    return payload?.status === 'IN_PROGRESS' && typeof payload.clockEntryId === 'string';
  });
}

/** True when a ticket has any waiting time row (or move carrying a clock), for the Waiting marker. */
export function hasWaitingTimeChange(waitingRows: readonly Pick<OutboxRow, 'kind' | 'payload' | 'state'>[]): boolean {
  return waitingRows.some((row) => {
    if (row.state === 'not_applied') return false;
    if (row.kind === 'time.start' || row.kind === 'time.pause') return true;
    if (row.kind === 'ticket.status') {
      const payload = parseJson<MovePayload>(row.payload);
      return Boolean(payload?.clockAt);
    }
    return false;
  });
}

/**
 * Part 1.2: attaches clock fields to a status move only when the ticket supports `timeLog`.
 * Start work (ASSIGNED -> IN_PROGRESS) and Resume (ON_HOLD -> IN_PROGRESS) carry clockEntryId,
 * clockAt and clockSource. Moving out of IN_PROGRESS carries clockAt and clockSource.
 */
export function withMoveClock(
  fromStatus: string,
  toStatus: string,
  hasTimeLog: boolean,
  payload: Record<string, unknown>,
  clockEntryId: string,
  atIso: string,
): { payload: Record<string, unknown>; startsClock: boolean; clockEntryId: string | null } {
  if (!hasTimeLog) return { payload, startsClock: false, clockEntryId: null };
  if (toStatus === 'IN_PROGRESS' && (fromStatus === 'ASSIGNED' || fromStatus === 'ON_HOLD')) {
    return {
      payload: { ...payload, clockEntryId, clockAt: atIso, clockSource: 'PHONE' as const },
      startsClock: true,
      clockEntryId,
    };
  }
  if (fromStatus === 'IN_PROGRESS' && toStatus !== 'IN_PROGRESS') {
    return {
      payload: { ...payload, clockAt: atIso, clockSource: 'PHONE' as const },
      startsClock: false,
      clockEntryId: null,
    };
  }
  return { payload, startsClock: false, clockEntryId: null };
}

// --- Part 3: AC-18 forgotten clock offer ---

export type ForgottenClockOffer =
  | { kind: 'backdate'; fromIso: string; timeText: string; title: string }
  | { kind: 'now_only'; title: string };

export type ForgottenClockInput = {
  ticket: TicketDetail;
  clock: MyClockState;
  waitingRows: readonly WaitingRowLike[];
  now: Date;
  /** The step just tapped right now: excluded so its own `now` tick never masks earlier activity. */
  justTickedStepId?: string;
  myUserId?: string | null;
  myEmail?: string | null;
  snoozedUntilMs?: number | null;
};

/**
 * Spec 0039, AC-18: computes the forgotten-clock prompt when ticking a step while your clock is
 * off on an In progress ticket. Pure function of `timeLog.rules`, cached activity and waiting rows.
 */
export function forgottenClockOffer(input: ForgottenClockInput): ForgottenClockOffer | null {
  const { ticket, clock, waitingRows, now, justTickedStepId, myUserId, myEmail, snoozedUntilMs } = input;
  const tl = ticket.timeLog;
  if (!tl) return null;
  if (ticket.status !== 'IN_PROGRESS') return null;
  if (clock.running !== null) return null;
  if (!canClockOnTicket(ticket, waitingRows, clock)) return null;

  const nowMs = now.getTime();
  if (snoozedUntilMs != null && nowMs < snoozedUntilMs) return null;

  const { dayStartUtcMs } = manilaParts(nowMs);
  const shiftStartMinutes = tl.rules.shiftStartMinutes ?? DEFAULT_SHIFT_START_MINUTES;
  const backdateMaxMinutes = tl.rules.backdateMaxMinutes ?? DEFAULT_BACKDATE_MAX_MINUTES;

  const shiftStartMs = dayStartUtcMs + shiftStartMinutes * 60_000;
  const minWindowMs = nowMs - backdateMaxMinutes * 60_000;

  // 1. Your last tick on this ticket today (Manila)
  let lastTickTodayMs = -Infinity;
  const normalizedEmail = myEmail?.trim().toLowerCase() ?? null;
  for (const issue of ticket.issues) {
    for (const step of issue.steps) {
      if (step.id === justTickedStepId || !step.checkedAt) continue;
      // Match the caller when server provides identity fields; otherwise count the step's tick
      if (step.checkedByMe === false) continue;
      if (step.checkedByMe !== true) {
        if (step.checkedByUserId && myUserId && step.checkedByUserId !== myUserId) continue;
        if (step.checkedByEmail && normalizedEmail && step.checkedByEmail.trim().toLowerCase() !== normalizedEmail) continue;
      }
      const ms = Date.parse(step.checkedAt);
      if (!Number.isNaN(ms) && ms >= dayStartUtcMs && ms <= nowMs && ms > lastTickTodayMs) {
        lastTickTodayMs = ms;
      }
    }
  }
  // Waiting step ticks on this ticket belong to this user
  for (const row of waitingRows) {
    if (row.state === 'not_applied' || row.kind !== 'ticket.step' || row.target_id !== ticket.id) continue;
    const payload = parseJson<StepPayload>(row.payload);
    if (!payload?.checked || payload.stepId === justTickedStepId) continue;
    const ms = Date.parse(payload.at ?? row.created_at);
    if (!Number.isNaN(ms) && ms >= dayStartUtcMs && ms <= nowMs && ms > lastTickTodayMs) {
      lastTickTodayMs = ms;
    }
  }

  // 2. End of your last entry on this ticket today (Manila)
  let lastTicketEndTodayMs = -Infinity;
  for (const entry of clock.myEntries) {
    if (entry.ticketId !== ticket.id || entry.endedAtMs === null) continue;
    const end = entry.endedAtMs;
    if (end >= dayStartUtcMs && end <= nowMs && end > lastTicketEndTodayMs) {
      lastTicketEndTodayMs = end;
    }
  }
  const meOnTicket = tl.totals.perPerson.find((p) => p.isMe);
  if (meOnTicket?.lastEndedAt) {
    const ms = Date.parse(meOnTicket.lastEndedAt);
    if (!Number.isNaN(ms) && ms >= dayStartUtcMs && ms <= nowMs && ms > lastTicketEndTodayMs) {
      lastTicketEndTodayMs = ms;
    }
  }

  // 3. End of your last entry on any ticket
  const lastAnyEndMs = clock.lastEndedAtMs !== null && clock.lastEndedAtMs <= nowMs ? clock.lastEndedAtMs : -Infinity;

  const offeredMs = Math.min(
    nowMs,
    Math.max(shiftStartMs, minWindowMs, lastTickTodayMs, lastTicketEndTodayMs, lastAnyEndMs),
  );

  // Within a minute of now: only "Start now" and "Not now"
  if (nowMs - offeredMs <= 60_000) {
    return { kind: 'now_only', title: "Your clock isn't running. Start it now?" };
  }

  const timeText = formatManilaTime(offeredMs);
  return {
    kind: 'backdate',
    fromIso: new Date(offeredMs).toISOString(),
    timeText,
    title: `Your clock isn't running. Start it from ${timeText}?`,
  };
}

// --- Part 4.1: effective entries on one ticket (everyone's cached entries + waiting rows) ---

/**
 * Builds every non-removed entry on `ticket` (all mechanics' server entries plus this phone's
 * waiting time rows on top, offline-capped at shift end), for AC-21/22/23 send prefill.
 */
export function effectiveTicketEntries(
  ticket: TicketDetail,
  waitingRows: readonly WaitingRowLike[],
  now: Date = new Date(),
): (SplitEntry & { removedAt: Date | null })[] {
  const tl = ticket.timeLog;
  if (!tl) return [];
  const nowMs = now.getTime();
  const byId = new Map<string, { startedAtMs: number; endedAtMs: number | null; isMine: boolean }>();
  const myId = myMechanicIdOf(tl);

  for (const entry of tl.entries) {
    if (entry.marks?.removed) continue;
    const startedAtMs = Date.parse(entry.startedAt);
    if (Number.isNaN(startedAtMs)) continue;
    const endedAtMs = entry.endedAt ? Date.parse(entry.endedAt) : null;
    byId.set(entry.id, {
      startedAtMs,
      endedAtMs: endedAtMs !== null && !Number.isNaN(endedAtMs) ? endedAtMs : null,
      isMine: (myId !== null && entry.mechanicId === myId) || entry.id === tl.myRunningEntryId,
    });
  }

  const events: ClockEvent[] = [];
  for (const row of waitingRows) {
    if (row.state === 'not_applied' || row.target_id !== ticket.id) continue;
    const createdMs = Date.parse(row.created_at);
    if (row.kind === 'time.start') {
      const payload = parseJson<TimeStartPayload>(row.payload);
      if (!payload?.entryId || !payload.at) continue;
      const atMs = Date.parse(payload.at);
      if (!Number.isNaN(atMs)) events.push({ kind: 'start', atMs, createdMs, rowId: row.id, ticketId: ticket.id, entryId: payload.entryId });
    } else if (row.kind === 'time.pause') {
      const payload = parseJson<TimePausePayload>(row.payload);
      if (!payload?.entryId || !payload.at) continue;
      const atMs = Date.parse(payload.at);
      if (!Number.isNaN(atMs)) events.push({ kind: 'pause', atMs, createdMs, rowId: row.id, ticketId: ticket.id, entryId: payload.entryId });
    } else if (row.kind === 'ticket.status') {
      const payload = parseJson<MovePayload>(row.payload);
      if (!payload) continue;
      if (payload.status === 'IN_PROGRESS' && typeof payload.clockEntryId === 'string' && typeof payload.clockAt === 'string') {
        const atMs = Date.parse(payload.clockAt);
        if (!Number.isNaN(atMs)) events.push({ kind: 'start', atMs, createdMs, rowId: row.id, ticketId: ticket.id, entryId: payload.clockEntryId });
      } else if (payload.status !== 'IN_PROGRESS') {
        const atMs = Date.parse(typeof payload.clockAt === 'string' ? payload.clockAt : row.created_at);
        if (!Number.isNaN(atMs)) events.push({ kind: 'stop_ticket', atMs, createdMs, rowId: row.id, ticketId: ticket.id });
      }
    }
  }

  const kindOrder = (kind: ClockEvent['kind']) => (kind === 'start' ? 1 : 0);
  events.sort(
    (a, b) =>
      a.atMs - b.atMs ||
      kindOrder(a.kind) - kindOrder(b.kind) ||
      a.createdMs - b.createdMs ||
      a.rowId.localeCompare(b.rowId),
  );

  for (const event of events) {
    if (event.kind === 'start') {
      if (!byId.has(event.entryId)) {
        byId.set(event.entryId, { startedAtMs: event.atMs, endedAtMs: null, isMine: true });
      }
    } else if (event.kind === 'pause') {
      const target = byId.get(event.entryId);
      if (target) {
        const end = Math.min(event.atMs, entryCapMs(target.startedAtMs, tl.rules));
        target.endedAtMs = target.endedAtMs === null ? end : Math.min(target.endedAtMs, end);
      }
    } else if (event.kind === 'stop_ticket') {
      for (const existing of byId.values()) {
        if (existing.endedAtMs === null) {
          existing.endedAtMs = Math.min(entryCapMs(existing.startedAtMs, tl.rules), Math.max(existing.startedAtMs, event.atMs));
        }
      }
    }
  }

  const result: (SplitEntry & { removedAt: Date | null })[] = [];
  for (const entry of byId.values()) {
    const cap = entryCapMs(entry.startedAtMs, tl.rules);
    const effectiveEnd = entry.endedAtMs ?? (nowMs >= cap ? cap : null);
    if (effectiveEnd !== null && effectiveEnd <= entry.startedAtMs) continue;
    result.push({
      startedAt: new Date(entry.startedAtMs),
      endedAt: effectiveEnd !== null ? new Date(effectiveEnd) : null,
      removedAt: null,
    });
  }
  return result;
}

// --- Part 1.9: fallback cache patchers when readTicket fails after a time send succeeded ---

function rebuildTimeLog(tl: TicketTimeLog, entries: TimeLogEntry[], myEntryId: string | null, asOf: string): TicketTimeLog {
  const myId = myMechanicIdOf(tl) ?? entries.find((e) => e.id === myEntryId)?.mechanicId ?? null;
  const active = entries.filter((e) => !e.marks?.removed);
  const allSeconds = active.reduce((sum, e) => sum + e.seconds, 0);
  const mineEntries = myId ? active.filter((e) => e.mechanicId === myId) : [];
  const mineSeconds = mineEntries.reduce((sum, e) => sum + e.seconds, 0);
  const runningMine = mineEntries.find((e) => e.endedAt === null) ?? null;

  const perPerson = tl.totals.perPerson.map((person) => {
    if (myId && person.mechanicId !== myId) return person;
    if (!myId && !person.isMe) return person;
    const ended = mineEntries
      .map((e) => e.endedAt)
      .filter((v): v is string => Boolean(v))
      .sort()
      .at(-1) ?? person.lastEndedAt;
    return {
      ...person,
      seconds: mineSeconds,
      running: Boolean(runningMine),
      runningSince: runningMine?.startedAt ?? null,
      lastEndedAt: ended,
    };
  });

  if (myId && !perPerson.some((p) => p.isMe || p.mechanicId === myId)) {
    const sample = mineEntries[0];
    perPerson.push({
      mechanicId: myId,
      name: sample?.mechanicName ?? '',
      isMe: true,
      seconds: mineSeconds,
      running: Boolean(runningMine),
      runningSince: runningMine?.startedAt ?? null,
      lastEndedAt:
        mineEntries
          .map((e) => e.endedAt)
          .filter((v): v is string => Boolean(v))
          .sort()
          .at(-1) ?? null,
    });
  }

  return {
    ...tl,
    asOf,
    entries,
    totals: { allSeconds, perPerson },
    mineSeconds,
    myRunningEntryId: runningMine?.id ?? null,
  };
}

/** Keeps a successful `time.start` in the cached ticket if the follow-up detail read fails. */
export function patchTicketTimeStart(
  ticket: TicketDetail,
  answer: TimeStartResponse,
  payload: TimeStartPayload,
  nowIso: string = new Date().toISOString(),
): TicketDetail {
  if (!ticket.timeLog) return ticket;
  const entry: TimeLogEntry = answer.entry ?? {
    id: payload.entryId,
    mechanicId: myMechanicIdOf(ticket.timeLog) ?? '',
    mechanicName: ticket.timeLog.totals.perPerson.find((p) => p.isMe)?.name ?? '',
    startedAt: payload.at,
    endedAt: null,
    seconds: 0,
    startSource: payload.source,
    endSource: null,
    endReason: null,
    marks: {
      web: false,
      offline: false,
      adjusted: answer.adjusted,
      backdated: Boolean(payload.backdated),
      autoStoppedAt: null,
      corrected: null,
      removed: null,
    },
  };
  const rest = ticket.timeLog.entries.filter((e) => e.id !== entry.id);
  return {
    ...ticket,
    timeLog: rebuildTimeLog(ticket.timeLog, [...rest, entry], entry.id, nowIso),
  };
}

/** Keeps a successful `time.pause` in the cached ticket if the follow-up detail read fails. */
export function patchTicketTimePause(
  ticket: TicketDetail,
  answer: TimePauseResponse,
  payload: TimePausePayload,
  nowIso: string = new Date().toISOString(),
): TicketDetail {
  if (!ticket.timeLog) return ticket;
  let entries: TimeLogEntry[];
  if (answer.deleted) {
    entries = ticket.timeLog.entries.filter((e) => e.id !== payload.entryId);
  } else if (answer.entry) {
    const rest = ticket.timeLog.entries.filter((e) => e.id !== answer.entry!.id && e.id !== payload.entryId);
    entries = [...rest, answer.entry];
  } else {
    entries = ticket.timeLog.entries.map((e) => {
      if (e.id !== payload.entryId) return e;
      const endedAt = payload.at;
      const seconds = Math.max(0, (Date.parse(endedAt) - Date.parse(e.startedAt)) / 1000);
      return { ...e, endedAt, seconds, endSource: payload.source, endReason: 'PAUSE' };
    });
  }
  return {
    ...ticket,
    timeLog: rebuildTimeLog(ticket.timeLog, entries, null, nowIso),
  };
}

/** Ends a switched-away entry in its cached ticket if refreshing that ticket fails. */
export function patchTicketTimeSwitched(
  ticket: TicketDetail,
  entryId: string,
  endedAt: string,
  nowIso: string = new Date().toISOString(),
): TicketDetail {
  if (!ticket.timeLog) return ticket;
  const entries = ticket.timeLog.entries.map((e) => {
    if (e.id !== entryId) return e;
    const seconds = Math.max(0, (Date.parse(endedAt) - Date.parse(e.startedAt)) / 1000);
    return { ...e, endedAt, seconds, endSource: 'PHONE', endReason: 'SWITCH' };
  });
  return {
    ...ticket,
    timeLog: rebuildTimeLog(ticket.timeLog, entries, null, nowIso),
  };
}
