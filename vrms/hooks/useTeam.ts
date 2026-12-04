import { useCallback, useMemo, useState } from 'react';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { fetchRoster } from '../api/decisions';
import type { RosterRow } from '../logic/decisions';
import { buildTeam, teamTicket, type TeamTicket } from '../logic/team';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import type { TicketPage } from '../types';

type Snapshot = { roster: RosterRow[]; tickets: TeamTicket[]; fetchedAt: string };

/** D4b M1: Team's two reads, with the last answer kept on the phone. The view asks for a refresh. */
export function useTeam(userId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async () => {
    const cached = await readMeta<Snapshot>('vrms_team').catch(() => null);
    if (cached) setSnapshot((current) => current ?? cached);
    try {
      // No page or limit: every open ticket, as the web dashboard reads them
      const [open, roster] = await Promise.all([vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: 'open' } }), fetchRoster()]);
      const next = { roster, tickets: open.data.data.map(teamTicket), fetchedAt: new Date().toISOString() };
      setSnapshot(next);
      setError(null);
      setOffline(false);
      await writeMeta('vrms_team', next).catch(() => undefined);
    } catch (failure) {
      setOffline(isOfflineError(failure));
      setError(vrmsErrorMessage(failure, 'Unable to load the team.'));
    }
  }, []);

  const team = useMemo(() => (snapshot ? buildTeam(snapshot.roster, snapshot.tickets, userId) : null), [snapshot, userId]);
  return { team, fetchedAt: snapshot?.fetchedAt ?? null, error, offline, refresh };
}
