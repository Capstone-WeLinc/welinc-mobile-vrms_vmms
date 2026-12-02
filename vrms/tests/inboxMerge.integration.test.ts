// VRMS spec 0035, AC-15 and AC-16: the merged inbox order, the two cursors and ticket targets.
import { mergeInbox, vrmsTicketTarget, type VrmsInboxItem } from "../logic/inboxMerge";

const vmmsItem = (id: string, createdAt: string) => ({ id, createdAt, source: "general" });

function vrmsItem(id: string, createdAt: string, target: VrmsInboxItem["actionTarget"] = null): VrmsInboxItem {
  return {
    id,
    source: "vrms",
    type: "TICKET_ASSIGNED",
    title: "Assigned to you",
    message: "REP-1 · ABC 123",
    severity: "INFO",
    isRead: false,
    readAt: null,
    createdAt,
    actorName: null,
    repairTicketId: null,
    actionTarget: target,
  };
}

describe("merged inbox (AC-15)", () => {
  it("lists both systems newest first when both are fully loaded", () => {
    const { entries, hasMore, loadFrom } = mergeInbox(
      { system: "VMMS", items: [vmmsItem("m1", "2026-12-02T10:00:00Z"), vmmsItem("m2", "2026-12-02T08:00:00Z")], hasMore: false },
      { system: "VRMS", items: [vrmsItem("r1", "2026-12-02T09:00:00Z")], hasMore: false },
    );
    expect(entries.map((e) => e.key)).toEqual(["VMMS:general:m1", "VRMS:r1", "VMMS:general:m2"]);
    expect(entries.map((e) => e.system)).toEqual(["VMMS", "VRMS", "VMMS"]);
    expect(hasMore).toBe(false);
    expect(loadFrom).toEqual([]);
  });

  it("holds back older items until the source with more pages catches up", () => {
    const { entries, hasMore, loadFrom } = mergeInbox(
      { system: "VMMS", items: [vmmsItem("m1", "2026-12-02T10:00:00Z"), vmmsItem("m2", "2026-12-01T08:00:00Z")], hasMore: false },
      { system: "VRMS", items: [vrmsItem("r1", "2026-12-02T09:00:00Z")], hasMore: true },
    );
    // m2 is older than VRMS's oldest loaded item, and VRMS's next page may be newer than m2
    expect(entries.map((e) => e.key)).toEqual(["VMMS:general:m1", "VRMS:r1"]);
    expect(hasMore).toBe(true);
    expect(loadFrom).toEqual(["VRMS"]);
  });

  it("loads the source whose line is newest when both have more", () => {
    const { loadFrom } = mergeInbox(
      { system: "VMMS", items: [vmmsItem("m1", "2026-12-02T10:00:00Z")], hasMore: true },
      { system: "VRMS", items: [vrmsItem("r1", "2026-12-02T09:00:00Z")], hasMore: true },
    );
    expect(loadFrom).toEqual(["VMMS"]);
  });

  it("keeps one system's items when the other has none or failed", () => {
    const { entries } = mergeInbox(
      { system: "VMMS", items: [], hasMore: false },
      { system: "VRMS", items: [vrmsItem("r1", "2026-12-02T09:00:00Z")], hasMore: false },
    );
    expect(entries.map((e) => e.key)).toEqual(["VRMS:r1"]);
  });
});

describe("VRMS item target (AC-16)", () => {
  it("opens a repair ticket and nothing else", () => {
    expect(vrmsTicketTarget(vrmsItem("r1", "2026-12-02T09:00:00Z", { type: "REPAIR_TICKET", id: "t1" }))).toBe("t1");
    expect(vrmsTicketTarget(vrmsItem("r2", "2026-12-02T09:00:00Z", { type: "VEHICLE", id: "v1" }))).toBeNull();
    expect(vrmsTicketTarget(vrmsItem("r3", "2026-12-02T09:00:00Z"))).toBeNull();
  });
});
