import { issueText } from './issueText';
import { canAddMechanics, chiefActions } from './chiefActions';
import type { OutboxRow, SuggestionPayload } from '../sync/replayRules';
import type { TicketDetail, TicketIssue, TicketView, VrmsPermissions } from '../types';
import { hasKey } from './permissions';
import { canEditCosts } from './costs';

// VRMS spec 0035 child 0002, T2e with the H3 header: what the ticket screen shows, decided from
// `status`, `moves[]`, `can`, `canRequestTransfer` and the permission keys, never a role.

export const TRACKER_STEPS = ['Assigned', 'In progress', 'Verification', 'Closed'] as const;

const ON_PATH: Record<string, number> = { ASSIGNED: 0, IN_PROGRESS: 1, FOR_VERIFICATION: 2, CLOSED: 3 };
const OFF_PATH_LABEL: Record<string, string> = {
  OPEN: 'Open',
  ON_HOLD: 'On hold',
  OUTSOURCED: 'Outsourced',
  PENDING_APPROVAL: 'Pending approval',
  CANCELLED: 'Cancelled',
};

/** AC-13: the job's tracker, or a label alone for a status off the path. */
export type Tracker = { kind: 'path'; current: number } | { kind: 'label'; label: string };

export function trackerFor(status: string): Tracker {
  if (status in ON_PATH) return { kind: 'path', current: ON_PATH[status] };
  return { kind: 'label', label: OFF_PATH_LABEL[status] ?? status };
}

const STATUS_WORDS: Record<string, string> = {
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  FOR_VERIFICATION: 'For verification',
  CLOSED: 'Closed',
  ...OFF_PATH_LABEL,
};

/** AC-13: the one line under the plate ("In progress · 2 days late"). */
export function headerLine(status: string, late: string | null): string {
  const word = STATUS_WORDS[status] ?? status;
  return late ? `${word} · ${late}` : word;
}

/** AC-18: the phone's text for a disabled move. */
const BLOCKED_TEXT: Record<string, string> = {
  beforePhoto: 'Add a Before photo to start',
  afterPhoto: 'Add an After photo to send this',
};

export function blockedText(code: string | null): string | null {
  if (!code) return null;
  return BLOCKED_TEXT[code] ?? 'This step is not available yet';
}

export type StepsMode = 'tick' | 'dimmed' | 'readOnly';

/**
 * AC-14: steps tick only while In progress and `can.work`. Assigned with `can.work` dims them
 * with "Start work to tick steps"; anything else is read only with no hint.
 */
export function stepsMode(ticket: Pick<TicketView, 'status' | 'can'>): StepsMode {
  const canWork = Boolean(ticket.can?.work);
  if (canWork && ticket.status === 'IN_PROGRESS') return 'tick';
  if (canWork && ticket.status === 'ASSIGNED') return 'dimmed';
  return 'readOnly';
}

/** AC-13 and AC-22: Edit steps shows with `can.editChecklist` on an Assigned or In progress ticket. */
export function canEditSteps(ticket: Pick<TicketView, 'status' | 'can'>): boolean {
  return Boolean(ticket.can?.editChecklist) && (ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS');
}

export type LocalSuggestions = Record<string, { state: 'dismissed' | 'sent'; at: string }>;

export type SuggestionMark = { state: 'waiting' } | { state: 'sent'; at: string };

/** AC-23: an issue's suggestion, still on this phone or sent. A refused one is neither: it lists under Not applied. */
export function suggestionMark(
  issueId: string,
  rows: { waiting: Pick<OutboxRow, 'kind' | 'payload'>[]; refused: Pick<OutboxRow, 'kind' | 'payload'>[] },
  local: LocalSuggestions,
): SuggestionMark | null {
  const holds = (list: Pick<OutboxRow, 'kind' | 'payload'>[]) => list.some((row) => suggestedIssue(row) === issueId);
  if (holds(rows.waiting)) return { state: 'waiting' };
  const mine = local[issueId];
  return mine?.state === 'sent' && !holds(rows.refused) ? { state: 'sent', at: mine.at } : null;
}

/** The issue a queued or refused suggestion is about. */
export function suggestedIssue(row: Pick<OutboxRow, 'kind' | 'payload'>): string | null {
  return row.kind === 'knowledge.suggestion' ? (JSON.parse(row.payload) as SuggestionPayload).repairIssueId : null;
}

export type SuggestReason =
  | { kind: 'CHANGE'; entryId: string; added: string[]; reworded: string[] }
  | { kind: 'NEW_ENTRY' };

/**
 * AC-23: the Suggest card shows on an issue once its last step is ticked, when (1) it has a known
 * fix and a ticked step was added or reworded, or (2) it has none and `knowledgeHint.recurring`.
 * Never on the chief's review, when a suggestion is open, or after Not now (or a send) here.
 */
export function suggestReason(
  issue: Pick<TicketIssue, 'id' | 'steps' | 'knowledgeEntry' | 'knowledgeHint'>,
  input: { permissions: VrmsPermissions | null; review: boolean; local: LocalSuggestions },
): SuggestReason | null {
  if (input.review || !hasKey(input.permissions, 'knowledge.suggest')) return null;
  if (input.local[issue.id] || issue.knowledgeHint?.suggestionOpen) return null;
  if (issue.steps.length === 0 || issue.steps.some((step) => !step.checkedAt)) return null;
  if (issue.knowledgeEntry) {
    const ticked = issue.steps.filter((step) => step.checkedAt);
    const added = ticked.filter((step) => step.origin === 'ADDED').map((step) => step.text);
    const reworded = ticked.filter((step) => step.origin !== 'ADDED' && step.editedAt).map((step) => step.text);
    if (added.length === 0 && reworded.length === 0) return null;
    return { kind: 'CHANGE', entryId: issue.knowledgeEntry.id, added, reworded };
  }
  return issue.knowledgeHint?.recurring ? { kind: 'NEW_ENTRY' } : null;
}

/** What the suggestion form opens with: the card's reason, else a change to the known fix, else a new entry. */
export function composerReason(issue: Pick<TicketIssue, 'id' | 'steps' | 'knowledgeEntry' | 'knowledgeHint'>, permissions: VrmsPermissions | null): SuggestReason {
  return (
    suggestReason(issue, { permissions, review: false, local: {} }) ??
    (issue.knowledgeEntry ? { kind: 'CHANGE', entryId: issue.knowledgeEntry.id, added: [], reworded: [] } : { kind: 'NEW_ENTRY' })
  );
}

/** AC-23: the text written for the mechanic, editable before Suggest. */
export function suggestionDraft(
  issue: Pick<TicketIssue, 'description' | 'steps'>,
  reason: SuggestReason,
  chiefRemark: string | null,
): string {
  const lines: string[] = [];
  if (reason.kind === 'CHANGE') {
    if (reason.added.length) lines.push('Steps I added:', ...reason.added.map((text) => `- ${text}`));
    if (reason.reworded.length) lines.push('Steps I reworded:', ...reason.reworded.map((text) => `- ${text}`));
  } else {
    lines.push(`Issue: ${issueText(issue.description)}`, 'Steps that fixed it:');
    lines.push(...[...issue.steps].sort((a, b) => a.position - b.position).map((step) => `- ${step.text}`));
  }
  if (chiefRemark) lines.push(`The chief's remark: ${chiefRemark}`);
  return lines.join('\n').slice(0, SUGGESTION_MAX);
}

export const SUGGESTION_MIN = 5;
export const SUGGESTION_MAX = 1000;

/** AC-24: "You reworded 1 and added 1", or null when the steps are the fix's own. */
export function changedStepsLine(issue: Pick<TicketIssue, 'steps'>): string | null {
  const added = issue.steps.filter((step) => step.origin === 'ADDED').length;
  const reworded = issue.steps.filter((step) => step.origin !== 'ADDED' && step.editedAt).length;
  if (!added && !reworded) return null;
  if (added && reworded) return `You reworded ${reworded} and added ${added}`;
  return added ? `You added ${added}` : `You reworded ${reworded}`;
}

export type MenuItem = 'transfer' | 'hold' | 'holdDate' | 'editSteps' | 'suggest' | 'reassign' | 'addMechanics' | 'moveDue' | 'costs';

/** AC-13: the "…" menu. Spec 0049, AC-22: Put on hold next to Ask for a transfer, Change date while held. */
export function menuItems(
  ticket: Pick<TicketDetail, 'status' | 'can' | 'canRequestTransfer'> & Partial<Pick<TicketDetail, 'isUnlocked'>>,
  suggestableIssues: number,
  permissions: VrmsPermissions | null,
  hold: { canHold?: boolean; canChangeDate?: boolean } = {},
): MenuItem[] {
  const items: MenuItem[] = [];
  if (ticket.canRequestTransfer) items.push('transfer');
  if (hold.canHold) items.push('hold');
  if (hold.canChangeDate) items.push('holdDate');
  if (canEditSteps(ticket)) items.push('editSteps');
  if (hasKey(permissions, 'knowledge.suggest') && suggestableIssues > 0) items.push('suggest');
  // The chief's answers to a late job, in the menu on any open ticket (the bar has them when late)
  const chief = chiefActions(ticket, permissions);
  if (chief.reassign) items.push('reassign');
  else if (canAddMechanics(ticket, permissions)) items.push('addMechanics');
  if (chief.moveDue) items.push('moveDue');
  // QA: costs and parts, by the web's rule (can.editCosts and the status)
  if (canEditCosts(ticket)) items.push('costs');
  // No history entry: the History tab already holds the truck's past repairs and this job's timeline
  return items;
}

/** AC-16: This truck shows on an open ticket assigned to you (spec 0036's gate); closed shows This repair only. */
export function showsTruckHistory(ticket: Pick<TicketView, 'status' | 'mechanics'>, userId: string): boolean {
  if (ticket.status === 'CLOSED' || ticket.status === 'CANCELLED') return false;
  return ticket.mechanics.some((mechanic) => mechanic.id === userId);
}

/** AC-16: "Same area" and "Brakes came up 2 times before" against this ticket's categories. */
export function truckHistoryFacts(
  thisTicket: Pick<TicketView, 'issues'>,
  past: { issues: { categoryName: string | null }[] }[],
): { sameArea: (row: { issues: { categoryName: string | null }[] }) => boolean; lines: string[] } {
  const mine = new Set(thisTicket.issues.map((issue) => issue.categoryName).filter((name): name is string => Boolean(name)));
  const counts = new Map<string, number>();
  for (const row of past) {
    for (const category of new Set(row.issues.map((issue) => issue.categoryName))) {
      if (category && mine.has(category)) counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const lines = [...counts.entries()]
    .filter(([, count]) => count > 0)
    .map(([category, count]) => `${category} came up ${count} ${count === 1 ? 'time' : 'times'} before`);
  return { sameArea: (row) => row.issues.some((issue) => issue.categoryName && mine.has(issue.categoryName)), lines };
}
