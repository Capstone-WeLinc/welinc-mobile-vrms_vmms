// VRMS spec 0035, AC-15 and AC-16: VMMS's and VRMS's inboxes in one list, newest first

export type InboxSystem = 'VMMS' | 'VRMS';

/** One item of `GET /vrms/notifications/inbox?view=flat`. */
export type VrmsInboxItem = {
  id: string;
  source: 'vrms';
  type: string;
  title: string;
  message: string;
  severity: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  actorName: string | null;
  repairTicketId: string | null;
  actionTarget: { type: string; id: string } | null;
};

export type InboxSource<T> = {
  system: InboxSystem;
  items: T[];
  /** The server has older items past this source's cursor. */
  hasMore: boolean;
};

export type MergedEntry<V, R> =
  | { system: 'VMMS'; key: string; createdAt: string; item: V }
  | { system: 'VRMS'; key: string; createdAt: string; item: R };

type Dated = { id: string; createdAt: string };

function time(iso: string): number {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? 0 : at;
}

/**
 * Merges the pages loaded so far. A source with more pages hides nothing of its own, but an
 * item of the other source older than its oldest loaded item waits: the unloaded page may hold
 * newer ones. `loadFrom` names the sources whose next page moves that line.
 */
export function mergeInbox<V extends Dated & { source?: string }, R extends Dated>(
  vmms: InboxSource<V>,
  vrms: InboxSource<R>,
): { entries: MergedEntry<V, R>[]; hasMore: boolean; loadFrom: InboxSystem[] } {
  const oldest = (items: Dated[]) => Math.min(...items.map((item) => time(item.createdAt)));
  const lines: { system: InboxSystem; at: number }[] = [];
  if (vmms.hasMore && vmms.items.length) lines.push({ system: 'VMMS', at: oldest(vmms.items) });
  if (vrms.hasMore && vrms.items.length) lines.push({ system: 'VRMS', at: oldest(vrms.items) });
  const cutoff = lines.length ? Math.max(...lines.map((line) => line.at)) : -Infinity;

  const entries: MergedEntry<V, R>[] = [
    ...vmms.items.map((item) => ({
      system: 'VMMS' as const,
      key: `VMMS:${item.source ?? ''}:${item.id}`,
      createdAt: item.createdAt,
      item,
    })),
    ...vrms.items.map((item) => ({
      system: 'VRMS' as const,
      key: `VRMS:${item.id}`,
      createdAt: item.createdAt,
      item,
    })),
  ]
    .filter((entry) => time(entry.createdAt) >= cutoff)
    .sort((a, b) => time(b.createdAt) - time(a.createdAt) || (a.key < b.key ? 1 : -1));

  const hasMore = vmms.hasMore || vrms.hasMore;
  const loadFrom = lines.filter((line) => line.at === cutoff).map((line) => line.system);
  // A source with more but nothing loaded yet still loads on the next tap
  if (vmms.hasMore && !vmms.items.length) loadFrom.push('VMMS');
  if (vrms.hasMore && !vrms.items.length) loadFrom.push('VRMS');
  return { entries, hasMore, loadFrom };
}

/** AC-16: the ticket a VRMS item opens in the Repairs tab, or null. */
export function vrmsTicketTarget(item: VrmsInboxItem): string | null {
  return item.actionTarget?.type === 'REPAIR_TICKET' ? item.actionTarget.id : null;
}
