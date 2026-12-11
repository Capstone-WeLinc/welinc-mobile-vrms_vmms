import { useCallback, useState } from 'react';

import { isOfflineError, vrmsApi, vrmsErrorMessage } from '../api/client';
import { ticketsInGarage, type GarageRef } from '../logic/garagePick';
import { teamTicket, type TeamTicket } from '../logic/team';
import { readMeta } from '../repositories/ticketCache';
import type { TicketPage } from '../types';

/**
 * The chief's All open list: `GET /vrms/repairs?view=open` with no page, as Team reads it. Offline
 * it shows Team's last all-garages copy (`vrms_team`), narrowed to the picked garage.
 */
export function useOpenTickets(garage: GarageRef | null) {
  const garageId = garage?.id ?? null;
  const [tickets, setTickets] = useState<TeamTicket[] | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(
    async (pull = false) => {
      if (pull) setRefreshing(true);
      try {
        const { data } = await vrmsApi.get<TicketPage>('/vrms/repairs', { params: { view: 'open', ...(garageId ? { garageId } : {}) } });
        setTickets(data.data.map(teamTicket));
        setFetchedAt(new Date().toISOString());
        setError(null);
        setOffline(false);
      } catch (failure) {
        const away = isOfflineError(failure);
        setOffline(away);
        setError(vrmsErrorMessage(failure, 'Unable to load the open tickets.'));
        if (away) {
          const cached = await readMeta<{ tickets: TeamTicket[]; fetchedAt: string }>('vrms_team').catch(() => null);
          if (cached) {
            setTickets((current) => current ?? ticketsInGarage(cached.tickets, garage));
            setFetchedAt((current) => current ?? cached.fetchedAt);
          }
        }
      } finally {
        setRefreshing(false);
      }
    },
    [garage, garageId],
  );

  return { tickets, fetchedAt, error, offline, refreshing, refresh };
}
