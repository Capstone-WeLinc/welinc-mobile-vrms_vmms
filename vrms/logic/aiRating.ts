import type { AiFeedback } from '../api/ticketReads';

export type LocalRatings = Record<string, AiFeedback>;

/** Your rating of a diagnosis: the server's or this phone's copy, whichever is newer. */
export function myRating(server: AiFeedback | null | undefined, local: AiFeedback | undefined): AiFeedback | null {
  if (!server || !local) return server ?? local ?? null;
  return local.updatedAt > server.updatedAt ? local : server;
}
