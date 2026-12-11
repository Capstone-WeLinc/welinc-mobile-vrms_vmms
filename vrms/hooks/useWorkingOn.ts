import { useCallback, useEffect, useState } from 'react';

import { queueClockPause, queueClockStart } from '../actions';
import { onTicketsChanged } from '../events';
import { lateText, stepProgress, workingOnTicket } from '../logic/myTickets';
import { canClockOnTicket, formatDuration, hasWaitingTimeChange } from '../logic/timeLog';
import { waitingRowsFor } from '../repositories/outbox';
import { readList, readMeta, readTicket, writeMeta } from '../repositories/ticketCache';
import { useClock } from '../sync/clockStore';
import { onOutboxChange } from '../sync/engine';
import { applyWaiting } from '../sync/overlay';
import type { TicketDetail, TicketView } from '../types';
import { haptic, showToast } from '../ui/feedback';

// VRMS spec 0035 child 0002, AC-10 & spec 0039, AC-9: the working on bar's facts. While a clock
// of yours runs, the bar shows that ticket ahead of the last worked rule, with live counting time
// and Pause. Otherwise it falls back to the last worked In progress ticket, with Start when the
// ticket carries timeLog and can be clocked.

export type WorkingOnClock =
  | { mode: 'running'; entryId: string; durationText: string; waiting: boolean }
  | { mode: 'stopped'; waiting: boolean };

export type WorkingOn = {
  ticketId: string;
  plate: string;
  late: string | null;
  ticked: number;
  total: number;
  next: string | null;
  clock: WorkingOnClock | null;
  onStart?: () => void;
  onPause?: () => void;
};

type LastWorked = { ticketId: string; at: string };

/** Call when the person opens or ticks a ticket on this phone. */
export async function markLastWorked(ticketId: string): Promise<void> {
  await writeMeta('vrms_last_worked_ticket', { ticketId, at: new Date().toISOString() } satisfies LastWorked);
}

type BaseSelection = {
  ticketId: string;
  plate: string;
  late: string | null;
  ticked: number;
  total: number;
  next: string | null;
  canClock: boolean;
  waitingTime: boolean;
};

export function useWorkingOn(userId: string | null): WorkingOn | null {
  const clock = useClock(userId);
  const runningTicketId = clock.running?.ticketId ?? null;
  const runningEntryId = clock.running?.entryId ?? null;
  const runningPlate = clock.running?.plate ?? null;
  const runningSeconds = clock.running?.ticketSeconds ?? 0;

  const [base, setBase] = useState<BaseSelection | null>(null);

  const read = useCallback(async () => {
    if (!userId) {
      setBase(null);
      return;
    }
    const [mine, last] = await Promise.all([readList(userId, 'mine'), readMeta<LastWorked>('vrms_last_worked_ticket')]);

    // Spec 0039, AC-9: a running clock always wins over the last worked rule
    let picked: TicketView | TicketDetail | null = null;
    if (runningTicketId) {
      const cached = await readTicket(userId, runningTicketId).catch(() => null);
      picked = cached?.ticket ?? mine.find((t) => t.id === runningTicketId) ?? null;
    }
    if (!picked && !runningTicketId) {
      const candidate = workingOnTicket(mine, last?.ticketId ?? null);
      if (candidate) {
        const cached = await readTicket(userId, candidate.id).catch(() => null);
        picked = cached?.ticket ?? candidate;
      }
    }

    if (!picked) {
      if (runningTicketId && runningPlate) {
        const rows = await waitingRowsFor(userId, runningTicketId).catch(() => []);
        setBase({
          ticketId: runningTicketId,
          plate: runningPlate,
          late: null,
          ticked: 0,
          total: 0,
          next: null,
          canClock: true,
          waitingTime: hasWaitingTimeChange(rows),
        });
      } else {
        setBase(null);
      }
      return;
    }

    const rows = await waitingRowsFor(userId, picked.id);
    const shown = applyWaiting(picked, rows);
    // Spec 0049, AC-22: a held ticket runs no clock, so the bar hides (a hold queued here too)
    if (shown.status === 'ON_HOLD' && runningTicketId !== picked.id) {
      setBase(null);
      return;
    }
    const progress = stepProgress(shown);
    const canClock = canClockOnTicket(shown, rows, {
      running: runningTicketId && runningEntryId
        ? {
            entryId: runningEntryId,
            ticketId: runningTicketId,
            plate: runningPlate ?? picked.vehiclePlate,
            startedAt: '',
            ticketSeconds: runningSeconds,
            entrySeconds: 0,
          }
        : null,
    });
    setBase({
      ticketId: picked.id,
      plate: picked.vehiclePlate,
      late: lateText(picked),
      ...progress,
      canClock,
      waitingTime: hasWaitingTimeChange(rows),
    });
  }, [runningEntryId, runningPlate, runningSeconds, runningTicketId, userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cache read and the server answer arrive later
    void read().catch(() => undefined);
    const stopTickets = onTicketsChanged(() => void read().catch(() => undefined));
    const stopOutbox = onOutboxChange(() => void read().catch(() => undefined));
    return () => {
      stopTickets();
      stopOutbox();
    };
  }, [read]);

  const handleStart = useCallback(() => {
    if (!userId || !base) return;
    haptic.tick();
    void queueClockStart(userId, base.ticketId, { running: clock.running })
      .then(({ switchedPlate }) => {
        if (switchedPlate) showToast(`Paused ${switchedPlate}`);
      })
      .catch(() => undefined);
  }, [base, clock.running, userId]);

  const handlePause = useCallback(() => {
    if (!userId || !base || !runningEntryId) return;
    haptic.tick();
    void queueClockPause(userId, base.ticketId, runningEntryId).catch(() => undefined);
  }, [base, runningEntryId, userId]);

  if (!base) return null;

  const isRunningHere = Boolean(runningTicketId && runningEntryId && base.ticketId === runningTicketId);
  const workingClock: WorkingOnClock | null = isRunningHere
    ? {
        mode: 'running',
        entryId: runningEntryId!,
        durationText: formatDuration(runningSeconds),
        waiting: base.waitingTime,
      }
    : base.canClock
      ? { mode: 'stopped', waiting: base.waitingTime }
      : null;

  return {
    ticketId: base.ticketId,
    plate: base.plate,
    late: base.late,
    ticked: base.ticked,
    total: base.total,
    next: base.next,
    clock: workingClock,
    onStart: handleStart,
    onPause: handlePause,
  };
}
