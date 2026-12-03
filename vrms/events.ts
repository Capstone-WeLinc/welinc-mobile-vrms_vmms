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
