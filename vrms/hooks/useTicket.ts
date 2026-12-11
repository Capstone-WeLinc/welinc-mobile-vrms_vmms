import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { computeMyClock, withMoveClock } from '../logic/timeLog';
import {
  allWaitingRows,
  dismiss as dismissRow,
  enqueue,
  enqueueBatch,
  newId,
  notAppliedRows,
  retryNotApplied,
  waitingRowsFor,
} from '../repositories/outbox';
import { readCachedTickets, readTicket, saveDetail } from '../repositories/ticketCache';
import { currentServerToday } from '../sync/clockStore';
import { markSwitchNotified, onOutboxChange, outboxChanged, syncNow } from '../sync/engine';
import { applyWaiting, waitingMove } from '../sync/overlay';
import { moveOf, type OutboxKind, type OutboxRow, type TimePausePayload } from '../sync/replayRules';
import type { TicketDetail, TicketView } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { otherGarageOf } from '../logic/garagePick';

// VRMS spec 0035, AC-6 to AC-8 and AC-11, and child 0001: one ticket, cache first, then the
// server's detail. Every write goes into the outbox first (online too, so there is one path),
// is drawn on top of the cached copy at once, and is sent by the sync engine.

export type HoldKind = 'hold.start' | 'hold.resume' | 'hold.date';

/**
 * Spec 0049, AC-22: a hold row's payload. The start and the date change come from their forms with
 * `clockAt` set; a resume gets a fresh clock entry when the ticket keeps a time log.
 */
export function holdPayload(
  kind: HoldKind,
  raw: Record<string, unknown>,
  hasTimeLog: boolean,
  atIso: string,
): { payload: Record<string, unknown>; startsClock: boolean } {
  if (kind !== 'hold.resume') return { payload: { ...raw, clockAt: raw.clockAt ?? atIso }, startsClock: false };
  if (!hasTimeLog) return { payload: { clockAt: atIso }, startsClock: false };
  return { payload: { clockEntryId: newId(), clockAt: atIso, clockSource: 'PHONE' }, startsClock: true };
}

export type MoveResult = { ok: true; waiting: boolean } | { ok: false; message: string };

const NOT_APPLIED = 'Not applied: ';

export function useTicket(userId: string, ticketId: string, online = true) {
  const [server, setServer] = useState<TicketView | TicketDetail | null>(null);
  const [hasDetail, setHasDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Spec 0046, AC-5: the ticket is at another garage this person doesn't work in. */
  const [otherGarage, setOtherGarage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [waiting, setWaiting] = useState<OutboxRow[]>([]);
  const [refused, setRefused] = useState<OutboxRow[]>([]);
  // Counts queue changes: a detail asked for before a change may answer the old step or status,
  // so it is read again rather than drawn over the change (a tick undid itself without this)
  const changes = useRef(0);

  const show = useCallback(
    async (detail: TicketDetail) => {
      setServer(detail);
      setHasDetail(true);
      setOffline(false);
      setError(null);
      await saveDetail(userId, detail).catch(() => undefined);
    },
    [userId],
  );

  const readQueue = useCallback(async () => {
    const [w, r] = await Promise.all([waitingRowsFor(userId, ticketId), notAppliedRows(userId, ticketId)]);
    // A change the engine sent updated the cache: show the server's copy from there. Read after the
    // queue and shown with it, so a sent change is never missing from both
    const cached = await readTicket(userId, ticketId);
    setWaiting(w);
    setRefused(r);
    if (cached) {
      setServer(cached.ticket);
      setHasDetail(cached.hasDetail);
    }
  }, [ticketId, userId]);

  const reload = useCallback(async (): Promise<void> => {
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const before = changes.current;
        const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${ticketId}`);
        if (changes.current !== before) continue;
        await show(data);
        break;
      }
    } catch (failure) {
      const refused = otherGarageOf(failure);
      if (refused) setOtherGarage(refused.garage);
      else if (isOfflineError(failure)) setOffline(true);
      else setError(vrmsErrorMessage(failure, 'Unable to load this ticket.'));
    } finally {
      setLoading(false);
    }
  }, [show, ticketId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const cached = await readTicket(userId, ticketId).catch(() => null);
      if (!active) return;
      if (cached) {
        setServer(cached.ticket);
        setHasDetail(cached.hasDetail);
        setLoading(false);
      }
      await readQueue().catch(() => undefined);
      if (active) void reload();
    })();
    const stop = onOutboxChange(() => {
      changes.current += 1;
      if (active) void readQueue().catch(() => undefined);
    });
    return () => {
      active = false;
      stop();
    };
  }, [readQueue, reload, ticketId, userId]);

  const ticket = useMemo(() => (server ? applyWaiting(server, waiting) : null), [server, waiting]);

  const send = useCallback(async () => {
    if (online) await syncNow(userId).catch(() => undefined);
  }, [online, userId]);

  /**
   * AC-8 and child 0001, AC-2 and AC-6: a status move is queued with the status the person saw,
   * then sent at once when online. A refusal the server gave right now comes back to the caller.
   */
  const move = useCallback(
    async (body: Record<string, unknown>, hold?: HoldKind): Promise<MoveResult> => {
      if (!ticket) return { ok: false, message: 'This ticket is not loaded yet.' };
      setMoving(true);
      setNotice(null);
      try {
        const { lastUpdatedAt: _ignored, ...rawPayload } = body;
        const tap = new Date();
        const atIso = tap.toISOString();
        const hasTimeLog = Boolean((ticket as TicketDetail).timeLog);
        const kind: OutboxKind = hold ?? 'ticket.status';
        // Spec 0049, AC-22: the hold routes take only their own fields; a resume carries the
        // status endpoint's Resume clock fields and starts the clock at once
        const { payload, startsClock } = hold
          ? holdPayload(hold, rawPayload, hasTimeLog, atIso)
          : withMoveClock(ticket.status, String(rawPayload.status ?? ''), hasTimeLog, rawPayload, newId(), atIso);
        let row: OutboxRow;
        if (startsClock) {
          const [cached, allWaiting] = await Promise.all([readCachedTickets(userId), allWaitingRows(userId)]);
          const clock = computeMyClock(
            cached.map((c) => c.ticket),
            allWaiting,
            tap,
            currentServerToday(),
          );
          if (clock.running && clock.running.ticketId !== ticketId) {
            const pausePayload: TimePausePayload = { entryId: clock.running.entryId, at: atIso, source: 'PHONE' };
            const batch = await enqueueBatch(
              [
                { owner: userId, kind: 'time.pause', ticketId: clock.running.ticketId, payload: pausePayload },
                { owner: userId, kind, ticketId, payload, baseStatus: ticket.status },
              ],
              tap,
            );
            row = batch[1]!;
            markSwitchNotified(clock.running.entryId);
            if (clock.running.plate) showToast(`Paused ${clock.running.plate}`);
          } else {
            row = await enqueue(
              { owner: userId, kind, ticketId, payload, baseStatus: ticket.status },
              tap,
            );
          }
        } else {
          row = await enqueue(
            { owner: userId, kind, ticketId, payload, baseStatus: ticket.status },
            tap,
          );
        }
        outboxChanged();
        await send();
        const refusedNow = (await notAppliedRows(userId, ticketId)).find((r) => r.id === row.id);
        if (refusedNow) {
          // Refused while the person waits: said where they acted, not left in the Not applied list
          await dismissRow(refusedNow);
          outboxChanged();
          const message = (refusedNow.last_error ?? '').replace(NOT_APPLIED, '');
          return { ok: false, message: message || 'The ticket could not be updated.' };
        }
        const stillWaiting = (await waitingRowsFor(userId, ticketId)).some((r) => r.id === row.id);
        return { ok: true, waiting: stillWaiting };
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : 'The change could not be saved.';
        setNotice(message);
        return { ok: false, message };
      } finally {
        setMoving(false);
        await readQueue().catch(() => undefined);
      }
    },
    [readQueue, send, ticket, ticketId, userId],
  );

  /** AC-10 and child 0001, AC-7: a tick is queued, shown at once, and sent as last write wins. */
  const toggleStep = useCallback(
    async (issueId: string, stepId: string, checked: boolean) => {
      setNotice(null);
      try {
        const tap = new Date();
        const hasTimeLog = Boolean((ticket as TicketDetail | null)?.timeLog);
        const payload = hasTimeLog
          ? { issueId, stepId, checked, at: tap.toISOString() }
          : { issueId, stepId, checked };
        await enqueue({ owner: userId, kind: 'ticket.step', ticketId, payload }, tap);
        outboxChanged();
        await readQueue();
        await send();
      } catch {
        haptic.warning();
        setNotice('That step could not be saved.');
      }
    },
    [readQueue, send, ticket, ticketId, userId],
  );

  /** Child 0001, AC-10: Dismiss (or Remove a photo). A dismissed move restores the server's copy. */
  const dismiss = useCallback(
    async (row: OutboxRow) => {
      await dismissRow(row);
      outboxChanged();
      if ((moveOf(row) || row.kind === 'hold.date') && online) await reload();
    },
    [online, reload],
  );

  /** Child 0001, AC-10: Retry a Not applied photo with the same file. */
  const retry = useCallback(
    async (row: OutboxRow) => {
      await retryNotApplied(row.id);
      outboxChanged();
      await send();
    },
    [send],
  );

  return {
    ticket,
    hasDetail,
    loading,
    offline,
    error,
    otherGarage,
    notice,
    moving,
    /** Child 0001, AC-3: this ticket's waiting changes. */
    waiting,
    /** A queued move: the next move waits until it is sent. */
    waitingMoveTo: waitingMove(waiting),
    /** Child 0001, AC-10: the changes the server refused, with their reason. */
    refused,
    reload,
    move,
    toggleStep,
    dismiss,
    retry,
    setNotice,
  };
}
