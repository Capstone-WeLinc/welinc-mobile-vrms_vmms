import type { FeedbackPayload, FixReason } from '../sync/replayRules';
import type { KnowledgeEntryDetail, KnownFixRow, TicketDetail, TicketIssue, VrmsPermissions } from '../types';
import { hasKey } from './permissions';

// VRMS spec 0044, AC-45 to AC-47: the phone's Known fixes rules, kept pure so they test without
// a screen. Editing stays on the web: nothing here changes a fix.

/** AC-31: the one reason list, in the spec's order. */
export const FLAG_REASONS: { id: FixReason; name: string }[] = [
  { id: 'WRONG_PROBLEM', name: 'Wrong problem' },
  { id: 'STEPS_DIDNT_FIT', name: 'Steps didn’t fit' },
  { id: 'STEP_MISSING', name: 'Step missing' },
  { id: 'WRONG_PARTS', name: 'Wrong parts' },
  { id: 'TOO_VAGUE', name: 'Too vague' },
  { id: 'OUT_OF_DATE', name: 'Out of date' },
  { id: 'UNSAFE', name: 'Unsafe' },
  { id: 'OTHER', name: 'Other' },
];

/** AC-31: Not followed has no Unsafe; someone who finds a fix unsafe flags it. */
export const NOT_FOLLOWED_REASONS = FLAG_REASONS.filter((reason) => reason.id !== 'UNSAFE');

export const NOTE_MIN = 5;
export const NOTE_MAX = 300;

/** The server's rule: a note is optional, 5 to 300 when given, and required for Other. */
export function noteError(reason: FixReason | null, note: string): string | null {
  const length = note.trim().length;
  if (!length) return reason === 'OTHER' ? 'Say what is wrong.' : null;
  return length < NOTE_MIN ? `At least ${NOTE_MIN} characters.` : null;
}

export const knowledgeOn = (permissions: VrmsPermissions | null) =>
  hasKey(permissions, 'knowledge.view') && permissions?.modules.knowledge !== false;

export const canFlag = (permissions: VrmsPermissions | null) => knowledgeOn(permissions) && hasKey(permissions, 'knowledge.suggest');

const works = (ticket: TicketDetail, permissions: VrmsPermissions | null) =>
  Boolean(ticket.can?.work) || hasKey(permissions, 'ticket.administer');

/** AC-37: only on an issue not already on this fix, while the server still links (Assigned, In progress). */
export function canUseFix(ticket: TicketDetail, issue: TicketIssue, entryId: string, permissions: VrmsPermissions | null): boolean {
  return (
    knowledgeOn(permissions) &&
    works(ticket, permissions) &&
    (ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS') &&
    issue.knowledgeEntry?.id !== entryId
  );
}

/** AC-33: on a linked issue, for the people working it; a cancelled ticket takes none. */
export function canSayWhy(ticket: TicketDetail, issue: TicketIssue, entryId: string, permissions: VrmsPermissions | null): boolean {
  return canFlag(permissions) && works(ticket, permissions) && ticket.status !== 'CANCELLED' && issue.knowledgeEntry?.id === entryId;
}

/** "Used on 23 repairs", or "Not used yet" (spec 0051 AC-7). */
export const usesText = (uses: number | null | undefined) =>
  !uses ? 'Not used yet' : `Used on ${uses} ${uses === 1 ? 'repair' : 'repairs'}`;

/** AC-46: models first, then pinned trucks that are not retired (drawn as plates), or "All trucks". */
export function appliesTo(entry: Pick<KnowledgeEntryDetail, 'appliesTo'>): { models: string; plates: string[]; all: boolean } {
  const models = entry.appliesTo?.truckModels.map((model) => model.label) ?? [];
  const trucks = entry.appliesTo?.trucks ?? [];
  return {
    models: models.join(', '),
    plates: trucks.filter((truck) => !truck.retired).map((truck) => truck.plate),
    // Retired pins only (editors see them) is not "All trucks"
    all: !models.length && !trucks.length,
  };
}

export const madeForTruck = (entry: Pick<KnowledgeEntryDetail, 'appliesTo'>, vehicleId: string | undefined) =>
  Boolean(vehicleId) && Boolean(entry.appliesTo?.trucks.some((truck) => !truck.retired && truck.vehicleId === vehicleId));

/** "v3 · Brakes · Brake pads", skipping what a fix lacks. */
export const fixMeta = (entry: Pick<KnowledgeEntryDetail, 'version' | 'category' | 'component'>) =>
  [entry.version ? `v${entry.version}` : null, entry.category?.name, entry.component?.name].filter(Boolean).join(' · ');

export const partText = (part: { name: string; quantity?: number }) =>
  part.quantity && part.quantity > 1 ? `${part.quantity} × ${part.name}` : part.name;

/** AC-38: the shown matches, at most 5, ranked from 1. */
export const offersFor = (rows: { id: string }[]) =>
  rows.slice(0, 5).map((row, index) => ({ entryId: row.id, rank: index + 1, source: 'WORD_SEARCH' as const, surface: 'PHONE' as const }));

/** AC-33: what this phone last said per issue. The server doesn't send the saved reason back. */
export type SaidWhy = Record<string, { entryId: string; reason: FixReason }>;

export const rememberNotFollowed = (said: SaidWhy | null, payload: FeedbackPayload & { issueId: string }): SaidWhy => ({
  ...said,
  [payload.issueId]: { entryId: payload.entryId, reason: payload.reason },
});

export const saidReason = (said: SaidWhy | null, issue: Pick<TicketIssue, 'id' | 'knowledgeEntry'>): FixReason | null => {
  const row = said?.[issue.id];
  return row && row.entryId === issue.knowledgeEntry?.id ? row.reason : null;
};

/** AC-47, offline: the saved fixes as list rows, Active only, matched on the typed words. */
export function savedRows(entries: KnowledgeEntryDetail[], term: string, system: string | null): KnownFixRow[] {
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter((entry) => entry.status === 'ACTIVE' && (!system || entry.category?.id === system))
    .filter((entry) => {
      const text = `${entry.name} ${entry.symptoms ?? ''}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      category: entry.category ?? { id: '', name: '' },
      component: entry.component ?? null,
      uses: entry.headline?.uses ?? null,
    }));
}
