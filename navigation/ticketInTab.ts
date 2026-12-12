import type { BackLabel } from "../vrms/navigation";

/**
 * Params that open a ticket inside a tab. `initial: false` puts the tab's own list under it: without
 * it, a tab not opened yet starts on the ticket, so Back leaves the tab and the list is out of reach.
 */
export const ticketInTab = (ticketId: string, from: BackLabel) =>
  ({ screen: "Ticket", params: { ticketId, from }, initial: false }) as const;
