// VRMS spec 0035 child 0002: the cached tickets changed (a list page or a detail was written), so
// views reading the cache outside the list screen (the working on bar, AC-10) read it again.

type Listener = () => void;
const listeners = new Set<Listener>();

export function onTicketsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ticketsChanged(): void {
  for (const listener of listeners) listener();
}

// AC-32: a ticket screen opened (from the Inbox, a push, the Repairs list or the Dashboard), so the
// Inbox marks that ticket's notifications read at once, whichever way it was opened.
type OpenedListener = (ticketId: string) => void;
const openedListeners = new Set<OpenedListener>();

export function onTicketOpened(listener: OpenedListener): () => void {
  openedListeners.add(listener);
  return () => {
    openedListeners.delete(listener);
  };
}

export function ticketOpened(ticketId: string): void {
  for (const listener of openedListeners) listener(ticketId);
}

// AC-29: a transfer decided on To check, the ticket or the Decline form, so the other places show
// the outcome (the server stops sending a decided request). Kept for this app session only.
export type TransferOutcome = { requestId: string; ticketId: string; kind: 'approved' | 'declined'; text: string };
type DecidedListener = (outcome: TransferOutcome) => void;
const decidedListeners = new Set<DecidedListener>();
const decided = new Map<string, TransferOutcome>();

export function onTransferDecided(listener: DecidedListener): () => void {
  decidedListeners.add(listener);
  return () => {
    decidedListeners.delete(listener);
  };
}

export function transferDecided(outcome: TransferOutcome): void {
  decided.set(outcome.requestId, outcome);
  for (const listener of decidedListeners) listener(outcome);
}

export function decidedTransfer(requestId: string): TransferOutcome | null {
  return decided.get(requestId) ?? null;
}

// Sign out, or a different person signing in, cleared the VRMS data (services/userData.ts calls
// clearVrmsData): in-memory copies of the last person's data start over too.
type ClearedListener = () => void;
const clearedListeners = new Set<ClearedListener>();

export function onVrmsDataCleared(listener: ClearedListener): () => void {
  clearedListeners.add(listener);
  return () => {
    clearedListeners.delete(listener);
  };
}

export function vrmsDataCleared(): void {
  decided.clear();
  for (const listener of clearedListeners) listener();
}
