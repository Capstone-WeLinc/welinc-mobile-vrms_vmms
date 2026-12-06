import { vrmsApi } from './client';

// VRMS spec 0035 child 0002, AC-16 and AC-17: the ticket's History and AI reads. Online only;
// none of them is cached (signed links and fresh AI answers never go into SQLite).

export type TimelineEvent = {
  id: string;
  type: string;
  at: string;
  actor: { id: string | null; name: string | null } | null;
  changes: { field: string; before: string | null; after: string | null }[];
  note: string | null;
};

export async function fetchTimeline(ticketId: string): Promise<TimelineEvent[]> {
  const { data } = await vrmsApi.get<{ data: TimelineEvent[] }>(`/vrms/repairs/${ticketId}/timeline`, { params: { limit: 100 } });
  return data.data;
}

export type TruckHistoryTicket = {
  id: string;
  repairNumber: string;
  status: string;
  createdAt: string;
  closedAt: string | null;
  garageName: string;
  issues: { description: string; categoryName: string | null; resolutionNote: string | null }[];
};

/** Spec 0036: the truck's past repairs (newest first); the change rows are left out on the phone. */
export async function fetchTruckHistory(vehicleId: string): Promise<TruckHistoryTicket[]> {
  const { data } = await vrmsApi.get<{ data: ({ kind: 'ticket'; ticket: TruckHistoryTicket } | { kind: 'change' })[] }>(
    `/vrms/vehicles/${vehicleId}/history`,
    { params: { view: 'repairs', limit: 50 } },
  );
  return data.data.flatMap((row) => (row.kind === 'ticket' ? [row.ticket] : []));
}
