// VRMS spec 0035 child 0002: the ticket's header, steps, menu and Suggest card (AC-13 to AC-18,
// AC-23, AC-24), and the field rules and bodies of the send, edit, transfer, return and close
// sheets (AC-19, AC-21, AC-22, AC-27, AC-28).
import {
  changeCount,
  checklistPayload,
  closeBody,
  closeErrors,
  closeFormDirty,
  closeShape,
  distanceLine,
  draftFrom,
  remarksError,
  returnBody,
  sendBody,
  fixedFromSteps,
  parseHours,
  startSendForm,
  sendIssueError,
  stepError,
  sameSendForm,
  stepHours,
  hoursQuick,
  typicalHoursOf,
  tickedLost,
  transferBody,
  nameMatches,
  personLoad,
  searchByName,
  rankPeople,
  rememberPerson,
  transferNoteError,
  type CloseForm,
} from "../logic/forms";
import {
  blockedText,
  changedStepsLine,
  headerLine,
  menuItems,
  showsAi,
  showsTruckHistory,
  stepsMode,
  suggestReason,
  composerReason,
  suggestionDraft,
  suggestionMark,
  trackerFor,
  truckHistoryFacts,
} from "../logic/ticketRules";
import type { TicketDetail, TicketStep, VrmsPermissions } from "../types";

const perms = (keys: string[]): VrmsPermissions => ({ keys, version: 1, modules: {}, inRoster: true });
const can = (over: Record<string, boolean> = {}) => ({ work: true, verify: false, editCosts: false, assign: false, editChecklist: true, ...over });
const step = (id: string, over: Partial<TicketStep> = {}): TicketStep => ({ id, position: Number(id.slice(1)), text: `Step ${id}`, checkedAt: "x", origin: "TEMPLATE", editedAt: null, ...over });

describe("header and tracker (AC-13)", () => {
  it("puts path statuses on the tracker and others on a label", () => {
    expect(trackerFor("ASSIGNED")).toEqual({ kind: "path", current: 0 });
    expect(trackerFor("FOR_VERIFICATION")).toEqual({ kind: "path", current: 2 });
    expect(trackerFor("ON_HOLD")).toEqual({ kind: "label", label: "On hold" });
    expect(trackerFor("PENDING_APPROVAL")).toEqual({ kind: "label", label: "Pending approval" });
  });

  it("reads one line under the plate", () => {
    expect(headerLine("IN_PROGRESS", "2 days late")).toBe("In progress · 2 days late");
    expect(headerLine("ASSIGNED", null)).toBe("Assigned");
  });

  it("maps blocked moves to the phone's text (AC-18)", () => {
    expect(blockedText("beforePhoto")).toBe("Add a Before photo to start");
    expect(blockedText("afterPhoto")).toBe("Add an After photo to send this");
    expect(blockedText(null)).toBeNull();
  });
});

describe("steps (AC-14)", () => {
  it("tick only In progress with can.work; Assigned dims; else read only", () => {
    expect(stepsMode({ status: "IN_PROGRESS", can: can() })).toBe("tick");
    expect(stepsMode({ status: "ASSIGNED", can: can() })).toBe("dimmed");
    expect(stepsMode({ status: "ASSIGNED", can: can({ work: false }) })).toBe("readOnly");
    expect(stepsMode({ status: "ON_HOLD", can: can() })).toBe("readOnly");
    expect(stepsMode({ status: "IN_PROGRESS" })).toBe("readOnly");
  });
});

describe("the … menu (AC-13)", () => {
  const ticket = (over: Partial<TicketDetail> = {}) => ({ status: "IN_PROGRESS", can: can(), canRequestTransfer: true, ...over }) as TicketDetail;

  it("holds transfer, edit steps, suggest and history when each applies", () => {
    expect(menuItems(ticket(), 1, perms(["knowledge.suggest"]))).toEqual(["transfer", "editSteps", "suggest"]);
    expect(menuItems(ticket({ canRequestTransfer: false, status: "FOR_VERIFICATION" }), 1, perms([]))).toEqual([]);
    expect(menuItems(ticket(), 0, perms(["knowledge.suggest"]))).toEqual(["transfer", "editSteps"]);
  });

  it("shows the AI only with ai.use and never on the review (AC-17)", () => {
    expect(showsAi(perms(["ai.use"]), false)).toBe(true);
    expect(showsAi(perms(["ai.use"]), true)).toBe(false);
    expect(showsAi(perms([]), false)).toBe(false);
  });

  it("shows This truck only on an open ticket you're on (AC-16)", () => {
    expect(showsTruckHistory({ status: "IN_PROGRESS", mechanics: [{ id: "me", name: "Juan" }] }, "me")).toBe(true);
    expect(showsTruckHistory({ status: "CLOSED", mechanics: [{ id: "me", name: "Juan" }] }, "me")).toBe(false);
    expect(showsTruckHistory({ status: "IN_PROGRESS", mechanics: [] }, "me")).toBe(false);
  });

  it("tags the same area and counts each shared category", () => {
    const facts = truckHistoryFacts({ issues: [{ categoryName: "Brakes" }] } as never, [
      { issues: [{ categoryName: "Brakes" }, { categoryName: "Brakes" }] },
      { issues: [{ categoryName: "Electrical" }] },
      { issues: [{ categoryName: "Brakes" }] },
    ]);
    expect(facts.lines).toEqual(["Brakes came up 2 times before"]);
    expect(facts.sameArea({ issues: [{ categoryName: "Electrical" }] })).toBe(false);
  });
});

describe("Suggest a known fix (AC-23)", () => {
  const input = { permissions: perms(["knowledge.suggest"]), review: false, local: {} };
  const linked = (steps: TicketStep[], hint = { recurringCount: 0, recurring: false, suggestionOpen: false }) => ({
    id: "i1",
    description: "Brakes grind",
    steps,
    knowledgeEntry: { id: "k1" },
    knowledgeHint: hint,
  });

  it("reason 1: a linked issue with an added or reworded ticked step, once all are ticked", () => {
    const reason = suggestReason(linked([step("s1"), step("s2", { origin: "ADDED", text: "Torque bolts" }), step("s3", { editedAt: "y", text: "Bleed lines" })]), input);
    expect(reason).toEqual({ kind: "CHANGE", entryId: "k1", added: ["Torque bolts"], reworded: ["Bleed lines"] });
  });

  it("not before the last step is ticked, nor for the fix's own steps", () => {
    expect(suggestReason(linked([step("s1", { origin: "ADDED", checkedAt: null })]), input)).toBeNull();
    expect(suggestReason(linked([step("s1"), step("s2")]), input)).toBeNull();
  });

  it("the form opens with the card's reason, else a change to the fix, else a new entry", () => {
    expect(composerReason(linked([step("s1", { origin: "ADDED", text: "Torque bolts" })]), input.permissions)).toEqual({ kind: "CHANGE", entryId: "k1", added: ["Torque bolts"], reworded: [] });
    expect(composerReason(linked([step("s1", { checkedAt: null })]), input.permissions)).toEqual({ kind: "CHANGE", entryId: "k1", added: [], reworded: [] });
    expect(composerReason({ ...linked([]), knowledgeEntry: null }, input.permissions)).toEqual({ kind: "NEW_ENTRY" });
  });

  it("reason 2: an unlinked recurring issue", () => {
    const issue = { ...linked([step("s1")], { recurringCount: 4, recurring: true, suggestionOpen: false }), knowledgeEntry: null };
    expect(suggestReason(issue, input)).toEqual({ kind: "NEW_ENTRY" });
    expect(suggestReason({ ...issue, knowledgeHint: undefined }, input)).toBeNull();
  });

  it("never on the review, with one open, after Not now, or without the key", () => {
    const issue = linked([step("s1", { origin: "ADDED" })]);
    expect(suggestReason(issue, { ...input, review: true })).toBeNull();
    expect(suggestReason(linked([step("s1", { origin: "ADDED" })], { recurringCount: 0, recurring: false, suggestionOpen: true }), input)).toBeNull();
    expect(suggestReason(issue, { ...input, local: { i1: { state: "dismissed", at: "x" } } })).toBeNull();
    expect(suggestReason(issue, { ...input, permissions: perms([]) })).toBeNull();
  });

  it("writes the text from the steps, with the chief's remark", () => {
    const draft = suggestionDraft({ description: "Brakes grind", steps: [] }, { kind: "CHANGE", entryId: "k1", added: ["Torque bolts"], reworded: [] }, "Drum still scoring");
    expect(draft).toBe("Steps I added:\n- Torque bolts\nThe chief's remark: Drum still scoring");
    expect(suggestionDraft({ description: "Wiper dead", steps: [step("s2"), step("s1")] }, { kind: "NEW_ENTRY" }, null)).toBe(
      "Issue: Wiper dead\nSteps that fixed it:\n- Step s1\n- Step s2",
    );
  });

  it("says how the steps differ from the fix (AC-24)", () => {
    expect(changedStepsLine({ steps: [step("s1", { origin: "ADDED" }), step("s2", { editedAt: "y" })] })).toBe("You reworded 1 and added 1");
    expect(changedStepsLine({ steps: [step("s1")] })).toBeNull();
  });
});

describe("send for verification (AC-19)", () => {
  it("steps hours in quarters between 0.25 and 200", () => {
    expect(stepHours(null, 1)).toBe(0.25);
    expect(stepHours(0.25, -1)).toBeNull();
    expect(stepHours(1.5, 1)).toBe(1.75);
    expect(stepHours(200, 1)).toBe(200);
  });

  it("needs 5 to 500 characters unless the known fix was followed", () => {
    expect(sendIssueError({ knowledgeEntry: { id: "k1" } }, { followedKnownFix: true, whatFixedIt: "", hours: null })).toBeNull();
    expect(sendIssueError({ knowledgeEntry: null }, { followedKnownFix: true, whatFixedIt: "", hours: null })).toBe("Say what fixed it, in at least 5 characters.");
    expect(sendIssueError({ knowledgeEntry: null }, { followedKnownFix: false, whatFixedIt: "x".repeat(501), hours: null })).toBe("Keep it to 500 characters");
  });

  it("sends each issue's resolution", () => {
    const body = sendBody([{ id: "i1", knowledgeEntry: { id: "k1" } }, { id: "i2", knowledgeEntry: null }], {
      i1: { followedKnownFix: true, whatFixedIt: "", hours: 1.5 },
      i2: { followedKnownFix: true, whatFixedIt: " New fuse ", hours: null },
    });
    expect(body).toEqual({
      status: "FOR_VERIFICATION",
      resolutions: [
        { issueId: "i1", hoursSpent: 1.5, followedKnownFix: true },
        { issueId: "i2", resolutionNote: "New fuse" },
      ],
    });
  });
});

describe("edit steps (AC-22)", () => {
  const original = [step("s1"), step("s2", { checkedAt: null }), step("s3")];

  it("counts added, removed, reworded and moved steps", () => {
    const draft = draftFrom(original);
    expect(changeCount(original, draft)).toBe(0);
    expect(changeCount(original, [...draft, { key: "n1", text: "New step" }])).toBe(1);
    expect(changeCount(original, draft.slice(1))).toBe(1);
    expect(changeCount(original, [draft[0], { ...draft[1], text: "Reworded" }, draft[2]])).toBe(1);
    expect(changeCount(original, [draft[1], draft[0], draft[2]])).toBe(2);
  });

  it("warns how many ticked steps lose their tick", () => {
    const draft = draftFrom(original);
    expect(tickedLost(original, [{ ...draft[0], text: "Reworded" }, draft[1]])).toBe(2);
    expect(tickedLost(original, [draft[0], { ...draft[1], text: "x y z" }, draft[2]])).toBe(0);
  });

  it("needs at least 3 characters a step and sends the whole list with the version", () => {
    expect(stepError(" ab ")).toBe("At least 3 characters");
    expect(stepError("abc")).toBeNull();
    expect(checklistPayload({ id: "i1", checklistVersion: 4 }, [{ key: "s1", id: "s1", text: " A " }, { key: "n", text: "New" }])).toEqual({
      issueId: "i1",
      checklistVersion: 4,
      steps: [{ id: "s1", text: "A" }, { text: "New" }],
    });
  });
});

describe("transfer, return and reject (AC-21, AC-27, AC-29)", () => {
  it("leaves out an empty note and no suggestion", () => {
    expect(transferBody({ reasonId: "r1", note: "  ", suggestedMechanicId: null })).toEqual({ reasonId: "r1" });
    expect(transferBody({ reasonId: "r1", note: "Back pain", suggestedMechanicId: "m2" })).toEqual({ reasonId: "r1", note: "Back pain", suggestedMechanicId: "m2" });
  });

  it("needs a note only when the reason is Other, as the server does", () => {
    expect(transferNoteError("Other", "  ")).toBe("Say why when the reason is Other");
    expect(transferNoteError(" other ", "Family emergency")).toBeNull();
    expect(transferNoteError("Too much work", "")).toBeNull();
    expect(transferNoteError(null, "")).toBeNull();
  });

  it("needs 5 to 500 characters for remarks and reasons", () => {
    expect(remarksError("abcd")).toBe("Write at least 5 characters");
    expect(remarksError("Drum still scoring")).toBeNull();
    expect(returnBody(" Drum still scoring ", "u1")).toEqual({ status: "IN_PROGRESS", remarks: "Drum still scoring", lastUpdatedAt: "u1" });
  });
});

describe("verify and close (AC-28)", () => {
  it("counts the form as changed only when a value differs from what it opened with", () => {
    const start = form({ partsCost: "1200" });
    expect(closeFormDirty(start, { ...start })).toBe(false);
    expect(closeFormDirty(start, { ...start, partsCost: " 1200 " })).toBe(false);
    expect(closeFormDirty(start, { ...start, closingOdometer: "5" })).toBe(true);
    expect(closeFormDirty(start, { ...start, outcome: "BEYOND_REPAIR" })).toBe(true);
  });

  const form = (over: Partial<CloseForm> = {}): CloseForm => ({
    outcome: "REPAIRED",
    beyondRepairReason: "",
    estimatedRepairCost: "",
    closingOdometer: "120038",
    partsCost: "",
    laborCost: "",
    ...over,
  });
  const ticket = (needs: string | null, editCosts: boolean, truckInVmms = true) =>
    ({ truckInVmms, moves: [{ to: "CLOSED", needs }], can: can({ editCosts }) }) as unknown as TicketDetail;

  it("shapes the sheet from truckInVmms, needs and can.editCosts", () => {
    expect(closeShape(ticket(null, false))).toEqual({ showsOutcome: true, costs: "none" });
    expect(closeShape(ticket("costs", true, false))).toEqual({ showsOutcome: false, costs: "edit" });
    expect(closeShape(ticket("costs", false))).toEqual({ showsOutcome: true, costs: "blocked" });
  });

  it("requires the closing odometer from the opening reading up", () => {
    const shape = closeShape(ticket(null, false));
    expect(closeErrors(form({ closingOdometer: "" }), shape, 120000).closingOdometer).toBe("Enter the reading in whole km");
    expect(closeErrors(form({ closingOdometer: "119999" }), shape, 120000).closingOdometer).toBe("It came in at 120,000 km");
    expect(closeErrors(form({ closingOdometer: "10000000" }), shape, 120000).closingOdometer).toBe("That reading is too large");
    expect(closeErrors(form(), shape, 120000)).toEqual({});
    expect(distanceLine("120038", 120000)).toBe("+38 km since it came in");
    expect(distanceLine("1", 120000)).toBeNull();
  });

  it("checks the beyond repair reason, the estimate and the costs", () => {
    const shape = { showsOutcome: true, costs: "edit" as const };
    const errors = closeErrors(form({ outcome: "BEYOND_REPAIR", beyondRepairReason: "no", estimatedRepairCost: "1.234", partsCost: "", laborCost: "-1" }), shape, 120000);
    expect(errors).toEqual({
      beyondRepairReason: "Write at least 5 characters",
      estimatedRepairCost: "Pesos with up to 2 decimals",
      partsCost: "Enter an amount",
      laborCost: "Pesos with up to 2 decimals",
    });
  });

  it("sends only the fields that apply", () => {
    expect(closeBody(form(), { showsOutcome: false, costs: "none" }, "u1")).toEqual({ status: "CLOSED", lastUpdatedAt: "u1", closingOdometer: 120038 });
    expect(
      closeBody(form({ outcome: "BEYOND_REPAIR", beyondRepairReason: " Frame cracked ", estimatedRepairCost: "250000", partsCost: "1,200.50", laborCost: "800" }), { showsOutcome: true, costs: "edit" }, "u1"),
    ).toEqual({
      status: "CLOSED",
      lastUpdatedAt: "u1",
      closingOdometer: 120038,
      partsCost: 1200.5,
      laborCost: 800,
      closeOutcome: "BEYOND_REPAIR",
      beyondRepairReason: "Frame cracked",
      estimatedRepairCost: 250000,
    });
  });
});

describe("Suggest someone picker (AC-21)", () => {
  const people = [
    { id: "a", name: "Ana Reyes", email: "ana@welinc.com", openCount: 2, busy: true },
    { id: "b", name: "Ben Cruz", email: "ben.cruz@welinc.com", openCount: 0, busy: false },
    { id: "c", name: "Carlo Diaz", email: "carlo@welinc.com", openCount: 1, busy: false },
    { id: "d", name: "Dina Santos", email: "dina@welinc.com", openCount: 0, busy: false },
  ];

  it("puts people suggested before first, then people sharing your jobs, then the least loaded", () => {
    const { searching, rows } = rankPeople(people, "", ["c"], new Set(["a"]), 3);
    expect(searching).toBe(false);
    expect(rows.map((one) => one.id)).toEqual(["c", "a", "b"]);
  });

  it("searches everyone by name only, never by contact details (R9)", () => {
    expect(rankPeople(people, "cruz", [], new Set()).rows.map((one) => one.id)).toEqual(["b"]);
    expect(rankPeople(people, "santos dina", [], new Set()).rows.map((one) => one.id)).toEqual(["d"]);
    expect(rankPeople(people, "dina@", [], new Set()).rows).toEqual([]);
    expect(rankPeople(people, "zzz", [], new Set())).toEqual({ searching: true, rows: [] });
  });

  it("remembers the newest five suggestions without repeats, and says how loaded someone is", () => {
    expect(rememberPerson(["a", "b", "c", "d", "e"], "c")).toEqual(["c", "a", "b", "d", "e"]);
    expect(rememberPerson(["a", "b", "c", "d", "e"], "f")).toEqual(["f", "a", "b", "c", "d"]);
    expect(people.map(personLoad)).toEqual(["On a job", "Free now", "Free now", "Free now"]);
  });

  it("works with the mechanic's view of the list, where the server hides open counts", () => {
    const hidden = people.map((one) => ({ ...one, email: null, authUserId: null, openCount: null }));
    expect(hidden.map(personLoad)).toEqual(["On a job", "Free now", "Free now", "Free now"]);
    // Busy still sorts last; a null count is a tie, so names decide (never read as 0 open jobs)
    expect(rankPeople(hidden, "", [], new Set()).rows.map((one) => one.id)).toEqual(["b", "c", "d", "a"]);
    expect(personLoad({ busy: undefined as unknown as boolean, isAvailable: false })).toBe("On a job");
  });
});

describe("mechanic search (R9)", () => {
  const rows = [{ name: "José Ramos" }, { name: "Ben Cruz" }, { name: "Ana Reyes" }];
  it("matches names without accents or case, every word in any order", () => {
    expect(nameMatches("José Ramos", "jose")).toBe(true);
    expect(nameMatches("José Ramos", "ramos J")).toBe(true);
    expect(nameMatches("José Ramos", "rami")).toBe(false);
  });
  it("keeps picked rows on screen whatever is typed, in the given order", () => {
    expect(searchByName(rows, "")).toEqual(rows);
    expect(searchByName(rows, "cruz").map((one) => one.name)).toEqual(["Ben Cruz"]);
    expect(searchByName(rows, "cruz", (row) => row.name === "Ana Reyes").map((one) => one.name)).toEqual(["Ben Cruz", "Ana Reyes"]);
  });
});

describe("the send flow's start (AC-19)", () => {
  const step = (position: number, text: string, done = true) => ({ id: `s${position}`, position, text, checkedAt: done ? "2026-12-03T00:00:00.000Z" : null });

  it("writes What fixed it from the ticked steps, in order, whole steps up to 500", () => {
    expect(fixedFromSteps([step(2, "Bleed the brake lines."), step(1, "Replace the pads"), step(3, "Road test", false)])).toBe("Replace the pads; bleed the brake lines");
    const long = fixedFromSteps([step(1, "a".repeat(300)), step(2, "b".repeat(300))]);
    expect(long).toBe("a".repeat(300));
  });

  it("opens a sent back issue with what was sent before", () => {
    expect(startSendForm({ steps: [step(1, "Replace the pads")], resolutionNote: "New pads", hoursSpent: 2, followedKnownFix: null })).toEqual({
      followedKnownFix: false,
      whatFixedIt: "New pads",
      hours: 2,
    });
  });

  it("rounds typed hours to a quarter and empties a bad value", () => {
    expect([parseHours("1.3"), parseHours("2,5"), parseHours("0.05"), parseHours(""), parseHours("abc"), parseHours("999")]).toEqual([1.25, 2.5, 0.25, null, null, 200]);
  });
});

test("an issue's suggestion reads waiting, then sent; a refused one reads neither (AC-23)", () => {
  const row = { kind: "knowledge.suggestion", payload: JSON.stringify({ kind: "NEW_ENTRY", repairIssueId: "i1", body: "x" }) } as const;
  const local = { i1: { state: "sent", at: "2026-12-04T01:00:00Z" } } as const;
  expect(suggestionMark("i1", { waiting: [row], refused: [] }, local)).toEqual({ state: "waiting" });
  expect(suggestionMark("i2", { waiting: [row], refused: [] }, local)).toBeNull();
  expect(suggestionMark("i1", { waiting: [], refused: [] }, local)).toEqual({ state: "sent", at: local.i1.at });
  expect(suggestionMark("i1", { waiting: [], refused: [row] }, local)).toBeNull();
});

describe('hoursQuick (Send for verification, Hours on this issue)', () => {
  it('keeps the common values without a known fix', () => {
    expect(hoursQuick(null)).toEqual([0.5, 1, 2, 4]);
    expect(hoursQuick(0)).toEqual([0.5, 1, 2, 4]);
  });

  it('offers about half, typical and one and a half times, in quarter hours', () => {
    expect(hoursQuick(2)).toEqual([1, 2, 3]);
    expect(hoursQuick(3)).toEqual([1.5, 3, 4.5]);
    expect(hoursQuick(1.3)).toEqual([0.75, 1.25, 2]);
  });

  it('never goes under a quarter hour and lists each value once', () => {
    expect(hoursQuick(0.25)).toEqual([0.25, 0.5]);
    expect(hoursQuick(0.1)).toEqual([0.25]);
  });

  it('reads typical hours, else the estimate', () => {
    expect(typicalHoursOf({ knowledgeEntry: { id: 'k', typicalHours: 2, estimatedHours: 3 } })).toBe(2);
    expect(typicalHoursOf({ knowledgeEntry: { id: 'k', typicalHours: null, estimatedHours: 3 } })).toBe(3);
    expect(typicalHoursOf({ knowledgeEntry: null })).toBeNull();
  });
});

describe('Send for verification draft (R15)', () => {
  it('an hour added then removed is back at the start values, so no draft is kept', () => {
    const start = { followedKnownFix: false, whatFixedIt: 'Replaced the fuse', hours: null };
    const added = { ...start, hours: stepHours(start.hours, 1) };
    const removed = { ...added, hours: stepHours(added.hours, -1) };
    expect(sameSendForm(added, start)).toBe(false);
    expect(sameSendForm(removed, start)).toBe(true);
    expect(sameSendForm({ ...start, whatFixedIt: ' Replaced the fuse ' }, start)).toBe(true);
    expect(sameSendForm({ ...start, followedKnownFix: true }, start)).toBe(false);
  });
});
