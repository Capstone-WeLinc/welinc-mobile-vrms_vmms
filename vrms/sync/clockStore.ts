import { useEffect, useSyncExternalStore } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';

import { vrmsApi } from '../api/client';
import { onTicketsChanged, onVrmsDataCleared } from '../events';
import {
  NUDGE_SNOOZE_MS,
  computeMyClock,
  type MyClockState,
  type ServerTodaySnapshot,
} from '../logic/timeLog';
import { allWaitingRows } from '../repositories/outbox';
import { readCachedTickets, saveDetail } from '../repositories/ticketCache';
import type { TicketDetail, TicketView, TimeMeTodayResponse } from '../types';
import { clearSwitchNotifications, onOutboxChange } from './engine';
import type { OutboxRow } from './replayRules';

// Spec 0039, Part 2.6: one shared clock state and one timer for the whole app. The timer runs
// only while a clock is running, the app is in the foreground and at least one screen listens.
// Returning to the foreground refreshes the running ticket and GET /vrms/time/me/today.

const EMPTY_CLOCK: MyClockState = {
  running: null,
  todaySeconds: 0,
  perTicketSeconds: {},
  myEntries: [],
  lastEndedAtMs: null,
};

const TICK_INTERVAL_MS = 1_000;

let activeOwner: string | null = null;
let cachedTickets: (TicketView | TicketDetail)[] = [];
let waitingRows: OutboxRow[] = [];
let serverToday: ServerTodaySnapshot | null = null;
let snapshot: MyClockState = EMPTY_CLOCK;
let isForeground = AppState.currentState === undefined || AppState.currentState === 'active';
let readSeq = 0;

const nudgeSnoozedUntil = new Map<string, number>();
const listeners = new Set<() => void>();

let timer: ReturnType<typeof setInterval> | null = null;
let stopTickets: (() => void) | null = null;
let stopOutbox: (() => void) | null = null;
let stopCleared: (() => void) | null = null;
let appSub: NativeEventSubscription | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function sameDisplayedClock(a: MyClockState, b: MyClockState): boolean {
  if (Math.floor(a.todaySeconds / 60) !== Math.floor(b.todaySeconds / 60)) return false;
  if (a.running === null && b.running === null) return true;
  if (a.running === null || b.running === null) return false;
  return (
    a.running.entryId === b.running.entryId &&
    a.running.ticketId === b.running.ticketId &&
    a.running.plate === b.running.plate &&
    a.running.startedAt === b.running.startedAt &&
    Math.floor(a.running.ticketSeconds / 60) === Math.floor(b.running.ticketSeconds / 60) &&
    Math.floor(a.running.entrySeconds / 60) === Math.floor(b.running.entrySeconds / 60)
  );
}

function stopTimer(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function syncTimer(): void {
  const shouldRun = listeners.size > 0 && isForeground && snapshot.running !== null;
  if (shouldRun && !timer) {
    timer = setInterval(() => {
      if (!isForeground || !activeOwner) {
        stopTimer();
        return;
      }
      recompute(false);
    }, TICK_INTERVAL_MS);
  } else if (!shouldRun && timer) {
    stopTimer();
  }
}

function recompute(forceNotify: boolean): void {
  if (!activeOwner) {
    const changed = snapshot !== EMPTY_CLOCK;
    snapshot = EMPTY_CLOCK;
    stopTimer();
    if (changed || forceNotify) notify();
    return;
  }
  const next = computeMyClock(cachedTickets, waitingRows, new Date(), serverToday);
  const changed = forceNotify || !sameDisplayedClock(snapshot, next);
  snapshot = next;
  syncTimer();
  if (changed) notify();
}

async function readLocal(owner: string): Promise<void> {
  const mine = ++readSeq;
  try {
    const [cached, waiting] = await Promise.all([readCachedTickets(owner), allWaitingRows(owner)]);
    if (mine !== readSeq || activeOwner !== owner) return;
    cachedTickets = cached.map((entry) => entry.ticket);
    waitingRows = waiting;
    recompute(true);
  } catch {
    // Keep last good snapshot on transient SQLite read error
  }
}

/**
 * Refreshes `/vrms/time/me/today` and the running ticket(s) from the server, so a clock started
 * or stopped on the web shows here immediately (Part 2.6).
 */
export async function refreshClockFromServer(owner: string): Promise<void> {
  if (!owner || activeOwner !== owner) return;
  const previousRunningId = snapshot.running?.ticketId ?? null;
  let nextRunningId: string | null = null;
  try {
    const { data, headers } = await vrmsApi.get<TimeMeTodayResponse>('/vrms/time/me/today');
    if (activeOwner !== owner) return;
    // The server's clock, not the phone's: a phone running ahead would hide a clock started next
    const serverMs = Date.parse(String(headers?.date ?? ''));
    serverToday = { data, fetchedAt: new Date(Number.isNaN(serverMs) ? Date.now() : serverMs).toISOString() };
    nextRunningId = data.running?.ticketId ?? null;
    recompute(true);
  } catch {
    // Offline or older server without /vrms/time/me/today: keep working from cache + outbox
  }

  const ids = new Set<string>();
  if (previousRunningId) ids.add(previousRunningId);
  if (nextRunningId) ids.add(nextRunningId);

  if (ids.size > 0) {
    await Promise.allSettled(
      [...ids].map(async (ticketId) => {
        const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${ticketId}`);
        if (activeOwner === owner) await saveDetail(owner, data);
      }),
    );
    if (activeOwner === owner) await readLocal(owner);
  }
}

function attachGlobalListeners(): void {
  if (!stopTickets) {
    stopTickets = onTicketsChanged(() => {
      if (activeOwner) void readLocal(activeOwner);
    });
  }
  if (!stopOutbox) {
    stopOutbox = onOutboxChange(() => {
      if (activeOwner) void readLocal(activeOwner);
    });
  }
  if (!stopCleared) {
    stopCleared = onVrmsDataCleared(() => {
      clearClockState();
    });
  }
  if (!appSub) {
    appSub = AppState.addEventListener('change', (state) => {
      const nowActive = state === 'active';
      const becameActive = !isForeground && nowActive;
      isForeground = nowActive;
      if (nowActive) {
        recompute(false);
        if (becameActive && activeOwner) void refreshClockFromServer(activeOwner);
      } else {
        stopTimer();
      }
    });
  }
}

function detachGlobalListeners(): void {
  stopTimer();
  stopTickets?.();
  stopTickets = null;
  stopOutbox?.();
  stopOutbox = null;
  stopCleared?.();
  stopCleared = null;
  appSub?.remove();
  appSub = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attachGlobalListeners();
  syncTimer();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) detachGlobalListeners();
  };
}

function setOwner(owner: string | null): void {
  if (activeOwner === owner) return;
  activeOwner = owner;
  readSeq += 1;
  cachedTickets = [];
  waitingRows = [];
  serverToday = null;
  nudgeSnoozedUntil.clear();
  if (!owner) {
    snapshot = EMPTY_CLOCK;
    stopTimer();
    notify();
    return;
  }
  snapshot = EMPTY_CLOCK;
  notify();
  void readLocal(owner).then(() => {
    if (activeOwner === owner && isForeground) void refreshClockFromServer(owner);
  });
}

/** Shared live clock state across WorkingOnBar, Repairs header and Ticket screen. */
export function useClock(userId: string | null): MyClockState {
  useEffect(() => {
    setOwner(userId);
  }, [userId]);

  const state = useSyncExternalStore(subscribe, () => snapshot);
  return userId ? state : EMPTY_CLOCK;
}

/** Latest `/vrms/time/me/today` copy for switch checks in actions.ts / useTicket.ts. */
export function currentServerToday(): ServerTodaySnapshot | null {
  return serverToday;
}

/** AC-18: "Not now" keeps the forgotten-clock prompt quiet on that ticket for 30 minutes. */
export function snoozeForgottenClock(ticketId: string, now: Date = new Date()): void {
  nudgeSnoozedUntil.set(ticketId, now.getTime() + NUDGE_SNOOZE_MS);
}

export function forgottenClockSnoozedUntil(ticketId: string): number | null {
  return nudgeSnoozedUntil.get(ticketId) ?? null;
}

/** Sign out or another person signing in: clear every in-memory clock copy and stop the timer. */
export function clearClockState(): void {
  readSeq += 1;
  activeOwner = null;
  cachedTickets = [];
  waitingRows = [];
  serverToday = null;
  snapshot = EMPTY_CLOCK;
  nudgeSnoozedUntil.clear();
  clearSwitchNotifications();
  stopTimer();
  notify();
}
