import {
  buildInboxRows,
  dayTitle,
  markAllReadLocally,
  newRowKeys,
  sectionInbox,
  undoMarkAllLocally,
  unreadVrmsItemIds,
  type VrmsGroupItem,
  type VrmsInboxGroup,
} from "../services/inboxRows";
import type { MaintenanceNotification } from "../services/NotificationService";

const NOW = new Date(2026, 11, 3, 15, 0, 0); // 3 Dec 2026, 15:00 local

function at(day: number, hour: number): string {
  return new Date(2026, 11, day, hour, 0, 0).toISOString();
}

function item(id: string, createdAt: string, isRead: boolean, ticketId = "t1"): VrmsGroupItem {
  return {
    id,
    source: "vrms",
    type: "ticket.sent_back",
    title: "Sent back",
    message: `message ${id}`,
    severity: "INFO",
    isRead,
    readAt: isRead ? createdAt : null,
    createdAt,
    actorName: null,
    repairTicketId: ticketId,
    actionTarget: { type: "REPAIR_TICKET", id: ticketId },
  };
}

function group(key: string, items: VrmsGroupItem[], itemCount = items.length): VrmsInboxGroup {
  return {
    key,
    ticket: { id: key, repairNumber: `RT-${key}`, plate: "ABC 1234" },
    latest: items[0],
    items,
    itemCount,
    unreadCount: items.filter((entry) => !entry.isRead).length,
  };
}

function vmms(id: string, createdAt: string, read: boolean): MaintenanceNotification {
  return {
    id,
    kind: "DUE",
    message: `vmms ${id}`,
    title: "Due",
    createdAt,
    readAt: read ? createdAt : null,
    source: "maintenance",
    category: "MAINTENANCE",
    actionTarget: null,
  };
}

describe("buildInboxRows", () => {
  test("orders VRMS groups by their newest item among VMMS items, unread from each system's rule", () => {
    const groups = [
      group("t1", [item("a", at(3, 14), false), item("b", at(3, 9), true)]),
      group("t2", [item("c", at(2, 10), true, "t2")]),
    ];
    const { rows } = buildInboxRows(
      { system: "VMMS", items: [vmms("m1", at(3, 12), false), vmms("m2", at(1, 8), true)], hasMore: false },
      { system: "VRMS", items: groups, hasMore: false },
    );
    expect(rows.map((row) => [row.system, row.unread])).toEqual([
      ["VRMS", true],
      ["VMMS", true],
      ["VRMS", false],
      ["VMMS", false],
    ]);
    expect(rows[0].system === "VRMS" && rows[0].group.key).toBe("t1");
  });

  test("holds back the other system's older rows until a source with more pages loads its next", () => {
    const { rows, loadFrom } = buildInboxRows(
      { system: "VMMS", items: [vmms("m1", at(1, 8), true)], hasMore: false },
      { system: "VRMS", items: [group("t1", [item("a", at(3, 14), false)])], hasMore: true },
    );
    expect(rows.map((row) => row.key)).toEqual(["VRMS:t1"]);
    expect(loadFrom).toEqual(["VRMS"]);
  });
});

describe("sectionInbox", () => {
  test("New first, then read rows under Today, Yesterday and the date", () => {
    const { rows } = buildInboxRows(
      { system: "VMMS", items: [vmms("m1", at(2, 12), true), vmms("m2", at(1, 8), true)], hasMore: false },
      {
        system: "VRMS",
        items: [group("t1", [item("a", at(3, 14), false)]), group("t2", [item("c", at(3, 10), true, "t2")])],
        hasMore: false,
      },
    );
    expect(sectionInbox(rows, NOW).map((section) => [section.title, section.rows.map((row) => row.key)])).toEqual([
      ["New", ["VRMS:t1"]],
      ["Today", ["VRMS:t2"]],
      ["Yesterday", ["VMMS:maintenance:m1"]],
      ["1 Dec", ["VMMS:maintenance:m2"]],
    ]);
  });

  test("a row read on screen stays in New until the next refresh", () => {
    const before = buildInboxRows(
      { system: "VMMS", items: [], hasMore: false },
      { system: "VRMS", items: [group("t1", [item("a", at(3, 14), false)])], hasMore: false },
    ).rows;
    const sticky = newRowKeys(before);
    const after = buildInboxRows(
      { system: "VMMS", items: [], hasMore: false },
      { system: "VRMS", items: [group("t1", [item("a", at(3, 14), true)])], hasMore: false },
    ).rows;
    expect(sectionInbox(after, NOW, sticky)[0]).toMatchObject({ kind: "new", rows: [{ key: "VRMS:t1" }] });
    expect(sectionInbox(after, NOW)[0]).toMatchObject({ kind: "day", title: "Today" });
  });
});

describe("dayTitle", () => {
  test("adds the year only for another year, and survives a bad date", () => {
    expect(dayTitle(new Date(2025, 11, 30, 9).toISOString(), NOW)).toBe("30 Dec 2025");
    expect(dayTitle(at(3, 0), NOW)).toBe("Today");
    expect(dayTitle("not a date", NOW)).toBe("Earlier");
  });
});

describe("Mark all as read and Undo", () => {
  const groups = [
    group("t1", [item("a", at(3, 14), false), item("b", at(3, 9), true), item("d", at(3, 8), false)], 9),
    group("t2", [item("c", at(2, 10), true, "t2")]),
  ];

  test("Undo takes exactly the VRMS ids unread in the loaded pages", () => {
    expect(unreadVrmsItemIds(groups).sort()).toEqual(["a", "d"]);
  });

  test("marking all read and undoing restores the VRMS rows; VMMS stays read", () => {
    const ids = unreadVrmsItemIds(groups);
    const marked = markAllReadLocally(groups, [vmms("m1", at(3, 12), false)], at(3, 15));
    expect(marked.groups.every((entry) => entry.unreadCount === 0)).toBe(true);
    expect(marked.vmms[0].readAt).toBe(at(3, 15));

    const undone = undoMarkAllLocally(marked.groups, ids);
    expect(undone[0].unreadCount).toBe(2);
    expect(undone[0].latest.isRead).toBe(false);
    expect(undone[0].items.filter((entry) => !entry.isRead).map((entry) => entry.id)).toEqual(["a", "d"]);
    expect(undone[1]).toBe(marked.groups[1]);
  });
});
