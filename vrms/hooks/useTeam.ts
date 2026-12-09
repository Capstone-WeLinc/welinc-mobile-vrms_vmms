import { useCallback, useMemo, useState } from 'react';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { fetchRoster } from '../api/decisions';
import type { RosterRow } from '../logic/decisions';
import { rosterInGarage, ticketsInGarage, type GarageRef } from '../logic/garagePick';
import { buildTeam, teamTicket, type TeamTicket } from '../logic/team';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import type { TicketPage } from '../types';

type Snapshot = { roster: RosterRow[]; tickets: TeamTicket[]; fetchedAt: string; garageId?: string | null };

/** D4b M1: Team's two reads, with the last answer kept on the phone. The view asks for a refresh. */
export function useTeam(userId: string, garage: GarageRef | null = null) {
  const garageId = garage?.id ?? null;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async () => {
    // A picked garage is not the whole team: only the all-garages answer is kept for offline
    const cached = await readMeta<Snapshot>('vrms_team').catch(() => null);
    if (cached) setSnapshot((current) => current ?? cached);
    try {
      // No page or limit: every open ticket, as the web dashboard reads them
      const [open, roster] = await Promise.all([vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: 'open', ...(garageId ? { garageId } : {}) } }), fetchRoster(garageId)]);
      const next = { roster, tickets: open.data.data.map(teamTicket), fetchedAt: new Date().toISOString(), garageId };
      setSnapshot(next);
      setError(null);
      setOffline(false);
      if (!garageId) await writeMeta('vrms_team', next).catch(() => undefined);
    } catch (failure) {
      setOffline(isOfflineError(failure));
      setError(vrmsErrorMessage(failure, 'Unable to load the team.'));
    }
  }, [garageId]);

  // The last garage's answer never shows under a new pick while the new one loads
  // (the all-garages copy is narrowed on the phone meanwhile, and when offline)
  const current = useMemo(() => {
    if (!snapshot) return null;
    if ((snapshot.garageId ?? null) === garageId) return snapshot;
    if (!garage || snapshot.garageId) return null;
    const tickets = ticketsInGarage(snapshot.tickets, garage);
    return { ...snapshot, tickets, roster: rosterInGarage(snapshot.roster, tickets, garage) };
  }, [garage, garageId, snapshot]);
  const team = useMemo(() => (current ? buildTeam(current.roster, current.tickets, userId) : null), [current, userId]);
  return { team, fetchedAt: current?.fetchedAt ?? null, error, offline, refresh };
}
