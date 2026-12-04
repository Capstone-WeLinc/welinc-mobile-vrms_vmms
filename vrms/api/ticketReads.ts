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

/** What one similar repair was and how it was fixed; null when the server can't tell. */
export type CaseSummary = {
  plate: string | null;
  category: string | null;
  problem: string | null;
  fix: string | null;
  parts: { name: string; quantity: number | null }[];
  hours: number | null;
  closedAt: string | null;
  followedKnownFix: boolean | null;
};

export type AiFeedback = { helpful: boolean; rating: number | null; comment: string | null; updatedAt: string };

export type Diagnosis = {
  id: string;
  createdAt: string;
  /** The server answers `High`, `Moderate` or `Low`. */
  confidence: string;
  /** `summary` and `myFeedback` are absent on a server without them. */
  similar: { ticketId: string; repairNumber: string; description: string; summary?: CaseSummary | null }[];
  myFeedback?: AiFeedback | null;
  result: {
    summary: string;
    estimatedHours: number;
    probableCauses: string[];
    recommendedParts: { partName: string }[];
    safetyNote: string;
  };
};

export async function fetchLatestDiagnosis(ticketId: string): Promise<Diagnosis | null> {
  const { data } = await vrmsApi.get<{ data: Diagnosis | null }>(`/vrms/ai/tickets/${ticketId}/diagnoses/latest`);
  return data.data;
}

export async function askDiagnosis(ticketId: string): Promise<Diagnosis> {
  const { data } = await vrmsApi.post<Diagnosis>(`/vrms/ai/tickets/${ticketId}/diagnoses`);
  return data;
}

export async function rateDiagnosis(id: string, body: { helpful: boolean; rating?: number; comment?: string }): Promise<void> {
  await vrmsApi.put(`/vrms/ai/diagnoses/${id}/feedback`, body);
}
