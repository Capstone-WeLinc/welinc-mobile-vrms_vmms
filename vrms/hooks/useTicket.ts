import { isAxiosError } from 'axios';
import { useCallback, useEffect, useState } from 'react';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { STALE_MESSAGE } from '../logic/moves';
import { withStep } from '../logic/resolutions';
import { readTicket, saveDetail } from '../repositories/ticketCache';
import type { TicketDetail, TicketView } from '../types';

// VRMS spec 0035, AC-6 to AC-8 and AC-11: one ticket, cache first, then the server's detail.
export function useTicket(userId: string, ticketId: string) {
  const [ticket, setTicket] = useState<TicketView | TicketDetail | null>(null);
  const [hasDetail, setHasDetail] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const show = useCallback(
    async (detail: TicketDetail) => {
      setTicket(detail);
      setHasDetail(true);
      setOffline(false);
      setError(null);
      await saveDetail(userId, detail).catch(() => undefined);
    },
    [userId],
  );

  const reload = useCallback(async () => {
    try {
      const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${ticketId}`);
      await show(data);
    } catch (failure) {
      if (isOfflineError(failure)) setOffline(true);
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
        setTicket(cached.ticket);
        setHasDetail(cached.hasDetail);
        setLoading(false);
      }
      void reload();
    })();
    return () => {
      active = false;
    };
  }, [reload, ticketId, userId]);

  /** A status move (AC-8). A 409 stale answer reloads and says so (AC-11); nothing is resent. */
  const move = useCallback(
    async (body: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: unknown }> => {
      setMoving(true);
      setNotice(null);
      try {
        const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/status`, body);
        await show(data);
        return { ok: true };
      } catch (failure) {
        if (isAxiosError(failure) && failure.response?.status === 409) {
          await reload();
          setNotice(STALE_MESSAGE);
        } else {
          setNotice(vrmsErrorMessage(failure, 'The ticket could not be updated.'));
        }
        return { ok: false, error: failure };
      } finally {
        setMoving(false);
      }
    },
    [reload, show, ticketId],
  );

  /**
   * AC-10: tick or untick a step, shown at once; a refusal puts it back and says why. The tick
   * does not change the ticket's `updatedAt`, so a move after it is not stale.
   */
  const toggleStep = useCallback(
    async (issueId: string, stepId: string, checked: boolean) => {
      const before = ticket;
      if (!before) return;
      const previous =
        before.issues.find((i) => i.id === issueId)?.steps.find((s) => s.id === stepId)?.checkedAt ?? null;
      setNotice(null);
      setTicket(withStep(before, issueId, stepId, checked ? new Date().toISOString() : null));
      try {
        const { data } = await vrmsApi.patch<{ id: string; checkedAt: string | null }>(
          `/vrms/repairs/${ticketId}/issues/${issueId}/steps/${stepId}`,
          { checked },
        );
        // The cached copy catches up on the next detail load
        setTicket((current) => (current ? withStep(current, issueId, stepId, data.checkedAt) : current));
      } catch (failure) {
        setTicket((current) => (current ? withStep(current, issueId, stepId, previous) : current));
        setNotice(vrmsErrorMessage(failure, 'That step could not be saved.'));
      }
    },
    [ticket, ticketId],
  );

  return { ticket, hasDetail, loading, offline, error, notice, moving, reload, move, toggleStep, setNotice };
}
