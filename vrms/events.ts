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
