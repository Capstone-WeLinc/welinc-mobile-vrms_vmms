import type { ApprovalRule, OutsourceJob } from '../types';
import { formatPeso } from './format';

// Spec 0038, 0004 AC-42 to AC-45: approving an outside shop's cost, as the web's
// features/repair/lib/outsource.ts. The buttons follow the job's `canApprove`, never a role; the
// person who closed the job can't approve it (the server answers 403), but can return it.

const DAY_MS = 24 * 60 * 60 * 1000;
export const RETURN_REASON_MIN = 5;
export const RETURN_REASON_MAX = 500;

export type ShopDecisions = { approve: boolean; ret: boolean; closedByMe: boolean };

export function shopDecisions(job: Pick<OutsourceJob, 'state' | 'canApprove' | 'closedByUserId'> | null | undefined, viewerId: string): ShopDecisions {
  const waiting = Boolean(job && job.state === 'AWAITING_APPROVAL' && job.canApprove);
  const closedByMe = Boolean(job?.closedByUserId && job.closedByUserId === viewerId);
  return { approve: waiting && !closedByMe, ret: waiting, closedByMe };
}

export const APPROVAL_RULE_TEXT: Record<ApprovalRule, string> = {
  THRESHOLD: 'The cost reached the approval amount.',
  OVER_AUTHORIZED: 'The cost went over the authorized amount by more than allowed.',
  BOTH: 'The cost reached the approval amount and went over the authorized amount.',
};

/** "₱1,500.00 over the authorized amount (15%)", or null without an amount or a cost. */
export function overAuthorizedText(finalCost: number | null, authorizedAmount: number | null): string | null {
  if (finalCost == null || authorizedAmount == null || authorizedAmount <= 0) return null;
  const diff = Math.round((finalCost - authorizedAmount) * 100) / 100;
  const pct = Math.round((Math.abs(diff) / authorizedAmount) * 100);
  if (diff === 0) return 'Exactly the authorized amount';
  return diff > 0 ? `${formatPeso(diff)} over the authorized amount (${pct}%)` : `${formatPeso(-diff)} under the authorized amount`;
}

/** "4 days at the shop, 3 promised": whole days, at least 1. */
export function shopDaysText(job: Pick<OutsourceJob, 'sentAt' | 'expectedAt' | 'returnedAt'>): string | null {
  if (!job.returnedAt) return null;
  const days = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
  const took = days(job.sentAt, job.returnedAt);
  return `${took === 1 ? '1 day' : `${took} days`} at the shop, ${days(job.sentAt, job.expectedAt)} promised`;
}

export function returnReasonError(reason: string): string | null {
  const length = reason.trim().length;
  if (length < RETURN_REASON_MIN) return `Say what to fix in at least ${RETURN_REASON_MIN} characters`;
  if (length > RETURN_REASON_MAX) return `Keep it to ${RETURN_REASON_MAX} characters`;
  return null;
}

export type ShopOutcome = { kind: 'refresh' | 'show'; message: string };

/** A decision someone made first, or a changed ticket, reloads; anything else shows. */
export function shopDecisionFailure(status: number | null, code: string | null, message: string | null): ShopOutcome {
  if (status === null) return { kind: 'show', message: 'Decisions need a connection' };
  if (status === 409) return { kind: 'refresh', message: code === 'ALREADY_DECIDED' ? 'Someone already decided this' : 'This ticket changed. It has been reloaded.' };
  if (status === 403) return { kind: 'show', message: 'You can’t make this decision' };
  return { kind: 'show', message: message ?? 'That didn’t go through. Try again.' };
}
