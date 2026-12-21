import type { TicketDetail } from '../types';
import { formatPeso } from './format';
import { ESTIMATE_MAX } from './forms';

// QA (defense build): the chief edits costs and parts on the phone, with the web's rules
// (welinc-web-vrms CostsSection and nextAction.canEditCosts) and its route, PATCH
// /vrms/repairs/:id/costs with ticket.costs.edit. Online only, like the chief's other decisions.

const OPEN_FOR_COSTS = ['IN_PROGRESS', 'FOR_VERIFICATION', 'OUTSOURCED', 'PENDING_APPROVAL'];
const FINISHED = ['CLOSED', 'CANCELLED'];

/** The server's rule: `can.editCosts`, and In progress, For verification, Outsourced, Pending approval, or finished and unlocked. */
export function canEditCosts(ticket: Pick<TicketDetail, 'status' | 'can' | 'isUnlocked'>): boolean {
  if (!ticket.can?.editCosts) return false;
  return OPEN_FOR_COSTS.includes(ticket.status) || (FINISHED.includes(ticket.status) && Boolean(ticket.isUnlocked));
}

/** Saving costs on an unlocked finished ticket locks it again (the web asks first). */
export function costsLock(ticket: Pick<TicketDetail, 'status'>): boolean {
  return FINISHED.includes(ticket.status);
}

/** Web-aligned copy for an unlocked ticket banner and the costs save-and-lock warning (audit F4). */
export const UNLOCKED_BANNER = "Unlocked for editing. Lock it again when you're done; saving costs also locks it.";
export const COSTS_LOCK_HINT = 'Saving costs locks the ticket again. Make your other changes first.';

export type CostPartForm = { description: string; unitCost: string; quantity: string; knowledgeEntryPartId?: string };
export type CostForm = { mode: 'lump' | 'itemized'; partsCost: string; laborCost: string; parts: CostPartForm[] };
export type CostFormErrors = {
  partsCost?: string;
  laborCost?: string;
  parts?: string;
  rows: { description?: string; unitCost?: string; quantity?: string }[];
};

export const EMPTY_PART: CostPartForm = { description: '', unitCost: '', quantity: '1' };
export const PART_DESCRIPTION_MAX = 200;

const AMOUNT = /^\d+(\.\d{1,2})?$/;
/** The columns: amounts and a line's total are Decimal(10,2), a quantity an Int. */
const MAX_TEXT = formatPeso(ESTIMATE_MAX).slice(1);
const TOO_LARGE = `Enter ${MAX_TEXT} or less.`;
const QUANTITY_MAX = 2_147_483_647;
const clean = (text: string) => text.trim().replace(/,/g, '');
const toNumber = (text: string) => {
  const value = Number(clean(text));
  return Number.isFinite(value) ? value : 0;
};

/** The form as the ticket has it now (the web's formValues). */
export function costFormFrom(ticket: Pick<TicketDetail, 'isLumpSum' | 'repairParts' | 'partsCost' | 'laborCost'>): CostForm {
  const parts = ticket.repairParts ?? [];
  const itemized = ticket.isLumpSum === false && parts.length > 0;
  return {
    mode: itemized ? 'itemized' : 'lump',
    partsCost: ticket.partsCost != null && !itemized ? String(ticket.partsCost) : '',
    laborCost: ticket.laborCost != null ? String(ticket.laborCost) : '',
    parts: itemized
      ? parts.map((part) => ({
          description: part.description,
          unitCost: String(part.unitCost),
          quantity: String(part.quantity),
          ...(part.knowledgeEntryPartId ? { knowledgeEntryPartId: part.knowledgeEntryPartId } : {}),
        }))
      : [EMPTY_PART],
  };
}

function amountError(text: string, what: string): string | undefined {
  if (!clean(text)) return `Enter the ${what}`;
  if (!AMOUNT.test(clean(text))) return 'Pesos of 0 or more, with up to 2 decimals';
  return Number(clean(text)) > ESTIMATE_MAX ? TOO_LARGE : undefined;
}

/** The web's checks; only the picked mode is checked. Null when the form can be saved. */
export function costErrors(form: CostForm): CostFormErrors | null {
  const errors: CostFormErrors = { rows: [] };
  let bad = false;
  const laborCost = amountError(form.laborCost, 'labour cost');
  if (laborCost) [errors.laborCost, bad] = [laborCost, true];
  if (form.mode === 'lump') {
    const partsCost = amountError(form.partsCost, 'parts cost');
    if (partsCost) [errors.partsCost, bad] = [partsCost, true];
  } else {
    if (form.parts.length === 0) [errors.parts, bad] = ['Add at least one part', true];
    errors.rows = form.parts.map((part) => {
      const row: CostFormErrors['rows'][number] = {};
      const description = part.description.trim();
      if (!description) row.description = 'Enter a description';
      else if (description.length > PART_DESCRIPTION_MAX) row.description = `Keep it to ${PART_DESCRIPTION_MAX} characters`;
      const unitCost = amountError(part.unitCost, 'unit cost');
      if (unitCost) row.unitCost = unitCost;
      const quantity = part.quantity.trim();
      if (!/^[1-9]\d*$/.test(quantity)) row.quantity = 'A whole number, 1 or more';
      else if (Number(quantity) > QUANTITY_MAX) row.quantity = `Enter ${QUANTITY_MAX.toLocaleString('en-US')} or less.`;
      else if (!unitCost && toNumber(part.unitCost) * Number(quantity) > ESTIMATE_MAX) row.quantity = `Unit cost times quantity must be ${MAX_TEXT} or less.`;
      if (Object.keys(row).length > 0) bad = true;
      return row;
    });
  }
  return bad ? errors : null;
}

/** One part line's subtotal. */
export function partSubtotal(part: CostPartForm): number {
  return toNumber(part.unitCost) * Math.floor(toNumber(part.quantity));
}

/** Parts plus labour, as the form stands. */
export function costTotal(form: CostForm): number {
  const parts = form.mode === 'lump' ? toNumber(form.partsCost) : form.parts.reduce((sum, part) => sum + partSubtotal(part), 0);
  return parts + toNumber(form.laborCost);
}

/** The web's UpdateCostsPayload. */
export function costBody(form: CostForm, updatedAt: string) {
  return {
    isLumpSum: form.mode === 'lump',
    laborCost: toNumber(form.laborCost),
    lastUpdatedAt: updatedAt,
    ...(form.mode === 'lump'
      ? { partsCost: toNumber(form.partsCost) }
      : {
          parts: form.parts.map((part) => ({
            description: part.description.trim(),
            unitCost: toNumber(part.unitCost),
            quantity: Number(part.quantity.trim()),
            ...(part.knowledgeEntryPartId ? { knowledgeEntryPartId: part.knowledgeEntryPartId } : {}),
          })),
        }),
  };
}

/** "₱7,670.00": money always with 2 decimals (VRMS design rules). */
export function pesoText(value: number): string {
  return formatPeso(value);
}

export function sameCostForm(a: CostForm, b: CostForm): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The review's costs row: "₱7,670.00 · 3 parts", or a nudge when none are in yet. */
export function costsLine(ticket: Pick<TicketDetail, 'partsCost' | 'laborCost' | 'isLumpSum' | 'repairParts'>): string {
  if (ticket.partsCost == null && ticket.laborCost == null) return 'None added yet';
  const total = pesoText((ticket.partsCost ?? 0) + (ticket.laborCost ?? 0));
  const parts = ticket.isLumpSum === false ? (ticket.repairParts?.length ?? 0) : 0;
  return parts > 0 ? `${total} · ${parts} ${parts === 1 ? 'part' : 'parts'}` : total;
}
