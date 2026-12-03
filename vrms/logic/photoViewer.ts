// VRMS spec 0035 child 0002, AC-15: the photo viewer swipes through every photo on the ticket,
// Before first then After, each group's stored photos before its queued ones.

export type ViewerPage<S, Q> =
  | { kind: 'stored'; key: string; group: 'BEFORE' | 'AFTER'; photo: S }
  | { kind: 'queued'; key: string; group: 'BEFORE' | 'AFTER'; photo: Q };

export function viewerPages<S extends { id: string }, Q extends { key: string; group: string }>(
  before: S[],
  after: S[],
  queued: Q[],
): ViewerPage<S, Q>[] {
  const pages: ViewerPage<S, Q>[] = [];
  for (const [group, stored] of [['BEFORE', before], ['AFTER', after]] as const) {
    pages.push(...stored.map((photo) => ({ kind: 'stored' as const, key: photo.id, group, photo })));
    pages.push(...queued.filter((photo) => photo.group === group).map((photo) => ({ kind: 'queued' as const, key: photo.key, group, photo })));
  }
  return pages;
}

/** The page to show after the list changed (a move or a remove): the same key, else the nearest. */
export function keepPage(pages: { key: string }[], key: string | null, lastIndex: number): number {
  if (pages.length === 0) return -1;
  const found = key ? pages.findIndex((page) => page.key === key) : -1;
  if (found >= 0) return found;
  return Math.min(Math.max(lastIndex, 0), pages.length - 1);
}

/** "3 of 7". */
export function pageLabel(index: number, total: number): string {
  return `${index + 1} of ${total}`;
}
