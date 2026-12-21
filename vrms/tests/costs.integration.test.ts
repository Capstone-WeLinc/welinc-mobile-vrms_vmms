// QA (defense build): the chief's costs and parts on the phone, with the web's rules
// (welinc-web-vrms CostsSection, nextAction.canEditCosts) and body (PATCH /vrms/repairs/:id/costs).
import { canEditCosts, costBody, costErrors, costFormFrom, COSTS_LOCK_HINT, costsLine, costsLock, costTotal, pesoText, UNLOCKED_BANNER, type CostForm } from "../logic/costs";
import { menuItems } from "../logic/ticketRules";
import type { TicketDetail, VrmsPermissions } from "../types";

const ticket = (extra: Partial<TicketDetail> = {}) =>
  ({ status: "FOR_VERIFICATION", can: { editCosts: true }, canRequestTransfer: false, ...extra }) as TicketDetail;
const none: VrmsPermissions = { keys: [], version: 1, modules: {}, inRoster: false };

describe("who may edit costs, and when (the server's rule)", () => {
  it("needs can.editCosts", () => {
    expect(canEditCosts(ticket({ can: { editCosts: false } as TicketDetail["can"] }))).toBe(false);
  });

  it("In progress, For verification, Outsourced and Pending approval, never while Open, Assigned or On hold", () => {
    for (const status of ["IN_PROGRESS", "FOR_VERIFICATION", "OUTSOURCED", "PENDING_APPROVAL"]) expect(canEditCosts(ticket({ status }))).toBe(true);
    for (const status of ["OPEN", "ASSIGNED", "ON_HOLD"]) expect(canEditCosts(ticket({ status }))).toBe(false);
  });

  it("a finished ticket only once unlocked", () => {
    expect(canEditCosts(ticket({ status: "CLOSED" }))).toBe(false);
    expect(canEditCosts(ticket({ status: "CLOSED", isUnlocked: true }))).toBe(true);
    expect(costsLock(ticket({ status: "CLOSED" }))).toBe(true);
    expect(costsLock(ticket({ status: "CANCELLED" }))).toBe(true);
    expect(costsLock(ticket({ status: "IN_PROGRESS" }))).toBe(false);
  });

  it("matches the web unlock and costs lock copy (audit F4)", () => {
    expect(UNLOCKED_BANNER).toBe("Unlocked for editing. Lock it again when you're done; saving costs also locks it.");
    expect(COSTS_LOCK_HINT).toBe("Saving costs locks the ticket again. Make your other changes first.");
  });

  it("puts Costs and parts in the ... menu", () => {
    expect(menuItems(ticket(), 0, none)).toContain("costs");
    expect(menuItems(ticket({ status: "ASSIGNED" }), 0, none)).not.toContain("costs");
  });
});

describe("the form", () => {
  it("starts itemized when the ticket has parts, else lump sum", () => {
    const itemized = costFormFrom(
      ticket({ isLumpSum: false, partsCost: 1500, laborCost: 800, repairParts: [{ id: "p1", description: "Brake pads", unitCost: 750, quantity: 2, subtotal: 1500, knowledgeEntryPartId: "k1" }] }),
    );
    expect(itemized).toEqual({ mode: "itemized", partsCost: "", laborCost: "800", parts: [{ description: "Brake pads", unitCost: "750", quantity: "2", knowledgeEntryPartId: "k1" }] });
    expect(costFormFrom(ticket({ isLumpSum: true, partsCost: 1200, laborCost: null })).mode).toBe("lump");
    expect(costFormFrom(ticket()).parts).toHaveLength(1);
  });

  it("checks only the mode picked", () => {
    const lump: CostForm = { mode: "lump", partsCost: "1200", laborCost: "", parts: [{ description: "", unitCost: "x", quantity: "0" }] };
    expect(costErrors(lump)).toEqual({ laborCost: "Enter the labour cost", rows: [] });
    expect(costErrors({ ...lump, laborCost: "300.50" })).toBeNull();
    const items: CostForm = { mode: "itemized", partsCost: "abc", laborCost: "0", parts: [{ description: "", unitCost: "1.234", quantity: "1.5" }] };
    expect(costErrors(items)?.rows[0]).toEqual({
      description: "Enter a description",
      unitCost: "Pesos of 0 or more, with up to 2 decimals",
      quantity: "A whole number, 1 or more",
    });
    expect(costErrors({ ...items, parts: [] })?.parts).toBe("Add at least one part");
  });

  it("refuses what the columns cannot hold", () => {
    const row = (unitCost: string, quantity: string): CostForm => ({ mode: "itemized", partsCost: "", laborCost: "0", parts: [{ description: "Pads", unitCost, quantity }] });
    expect(costErrors({ mode: "lump", partsCost: "99,999,999.99", laborCost: "100000000", parts: [] })).toEqual({ laborCost: "Enter 99,999,999.99 or less.", rows: [] });
    expect(costErrors(row("100000000", "1"))?.rows[0]).toEqual({ unitCost: "Enter 99,999,999.99 or less." });
    expect(costErrors(row("50000000", "3"))?.rows[0]).toEqual({ quantity: "Unit cost times quantity must be 99,999,999.99 or less." });
    expect(costErrors(row("1", "2147483648"))?.rows[0]).toEqual({ quantity: "Enter 2,147,483,647 or less." });
    expect(costErrors(row("99999999.99", "1"))).toBeNull();
  });

  it("totals parts and labour and sends the web's body", () => {
    const form: CostForm = { mode: "itemized", partsCost: "", laborCost: "1,000", parts: [{ description: " Pads ", unitCost: "750", quantity: "2", knowledgeEntryPartId: "k1" }, { description: "Fluid", unitCost: "170", quantity: "1" }] };
    expect(costTotal(form)).toBe(2670);
    expect(costBody(form, "2026-12-11T00:00:00.000Z")).toEqual({
      isLumpSum: false,
      laborCost: 1000,
      lastUpdatedAt: "2026-12-11T00:00:00.000Z",
      parts: [
        { description: "Pads", unitCost: 750, quantity: 2, knowledgeEntryPartId: "k1" },
        { description: "Fluid", unitCost: 170, quantity: 1 },
      ],
    });
    expect(costBody({ ...form, mode: "lump", partsCost: "500" }, "v")).toEqual({ isLumpSum: true, laborCost: 1000, lastUpdatedAt: "v", partsCost: 500 });
  });

  it("shows money with 2 decimals", () => {
    expect(pesoText(7670)).toBe("₱7,670.00");
    expect(costsLine(ticket())).toBe("None added yet");
    expect(costsLine(ticket({ isLumpSum: false, partsCost: 1500, laborCost: 800, repairParts: [{ id: "p", description: "x", unitCost: 750, quantity: 2, subtotal: 1500 }] }))).toBe("₱2,300.00 · 1 part");
  });
});
