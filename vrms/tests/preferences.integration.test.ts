// VRMS spec 0035 child 0002, AC-33 and AC-34: the preferences view right after a save.
import { applyReset, type PreferencesView } from "../logic/preferences";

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
});
