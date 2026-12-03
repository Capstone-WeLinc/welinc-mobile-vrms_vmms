// VRMS spec 0035 child 0002, AC-33 and AC-34: the preferences view right after a save.
import { applyReset, normalizeChanges, type PreferencesView } from "../logic/preferences";

const view = (): PreferencesView => ({
  emailAvailable: true,
  pushAvailable: true,
  hasPushDevice: true,
  types: [
    { type: "ticket.assigned", label: "Assigned", group: "Your work", bell: true, bellLocked: "none", email: true, emailDefault: false, push: { value: false, default: true }, customized: true },
    { type: "ticket.overdue", label: "Late", group: "Deadlines", bell: true, bellLocked: "none", email: false, emailDefault: false, push: { value: true, default: true }, customized: false },
  ],
});

describe("applyReset", () => {
  it("sets the channels a change names and marks the type customized", () => {
    const next = applyReset(view(), [{ type: "ticket.overdue", push: false, email: true }]);
    expect(next.types[1]).toMatchObject({ push: { value: false, default: true }, email: true, bell: true, customized: true });
    expect(next.types[0]).toEqual(view().types[0]);
  });

  it("puts every channel back to its default on a full reset", () => {
    const next = applyReset(view(), [{ type: "ticket.assigned", bell: null, email: null, push: null }]);
    expect(next.types[0]).toMatchObject({ bell: true, email: false, push: { value: true, default: true }, customized: false });
  });

  it("is no longer customized once a switch goes back to its default", () => {
    const on = applyReset(view(), [{ type: "ticket.overdue", push: false }]);
    expect(on.types[1].customized).toBe(true);
    const back = applyReset(on, normalizeChanges(on, [{ type: "ticket.overdue", push: true }]));
    expect(back.types[1]).toMatchObject({ push: { value: true, default: true }, customized: false });
  });
});

describe("normalizeChanges", () => {
  it("sends a value at its default as null so the server drops the stored choice", () => {
    expect(normalizeChanges(view(), [{ type: "ticket.overdue", push: true }])).toEqual([{ type: "ticket.overdue", bell: null, email: null, push: null }]);
  });

  it("keeps a real change and clears the other channels already at their default", () => {
    expect(normalizeChanges(view(), [{ type: "ticket.assigned", push: true }])).toEqual([{ type: "ticket.assigned", bell: null, push: null }]);
    expect(normalizeChanges(view(), [{ type: "ticket.overdue", email: true }])).toEqual([{ type: "ticket.overdue", bell: null, email: true, push: null }]);
  });

  it("passes an unknown type through", () => {
    expect(normalizeChanges(view(), [{ type: "ticket.new", push: true }])).toEqual([{ type: "ticket.new", push: true }]);
  });
});
