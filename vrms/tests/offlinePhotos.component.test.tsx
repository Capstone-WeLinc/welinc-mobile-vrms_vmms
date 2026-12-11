// QA (defense build): offline, photos already uploaded vanished from the ticket and the Before photo
// rule blocked Start work although the photo was on the server. Repro and guard.
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { replayPass, type OutboxStore, type ReplayApi } from "../sync/replay";
import { effectiveBlock } from "../sync/overlay";
import type { OutboxRow } from "../sync/replayRules";
import type { TicketDetail } from "../types";

const mockMeta = new Map<string, unknown>();
jest.mock("../repositories/ticketCache", () => ({
  readMeta: jest.fn(async (key: string) => mockMeta.get(key) ?? null),
  writeMeta: jest.fn(async (key: string, value: unknown) => {
    mockMeta.set(key, value);
  }),
}));
const mockGet = jest.fn();
jest.mock("../api/client", () => ({
  vrmsApi: { get: (...args: unknown[]) => mockGet(...args) },
  vrmsErrorMessage: (_error: unknown, fallback: string) => fallback,
}));
jest.mock("../repositories/outbox", () => ({ enqueue: jest.fn() }));
jest.mock("../sync/engine", () => ({ onUploadProgress: () => () => undefined, outboxChanged: jest.fn(), syncNow: jest.fn() }));
jest.mock("expo-image-manipulator", () => ({ SaveFormat: { JPEG: "jpeg" }, ImageManipulator: {} }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("../camera/support", () => ({ hasInAppCamera: () => false }));
const mockFiles = new Map<string, string>();
jest.mock("../repositories/photoFiles", () => ({
  localPhotoUri: (id: string) => mockFiles.get(id) ?? null,
  keepPhotoFiles: jest.fn(async (photos: { id: string }[]) => {
    for (const photo of photos) mockFiles.set(photo.id, `file:///doc/vrms-photos/${photo.id}.jpg`);
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useTicketPhotos } = require("../hooks/useTicketPhotos") as typeof import("../hooks/useTicketPhotos");

const BEFORE = {
  id: "a1",
  kind: "VEHICLE_PHOTO",
  url: "https://blob/a1.jpg?se=2026-12-11T10:00:00Z&sig=x",
  thumbnailUrl: "https://blob/a1-thumb.jpg?se=2026-12-11T10:00:00Z&sig=x",
  createdAt: "2026-12-11T01:00:00.000Z",
};

beforeEach(() => {
  mockMeta.clear();
  mockFiles.clear();
  mockGet.mockReset();
});

describe("photos already uploaded, phone offline", () => {
  it("shows the photos read while online, from the phone's copy and its saved files", async () => {
    mockGet.mockResolvedValue({ data: { items: [BEFORE], can: { addFiles: true } } });
    const online = await renderHook(() => useTicketPhotos("u1", "t1", null, true, true, []));
    await waitFor(() => expect(online.result.current.before).toHaveLength(1));
    await online.unmount();

    // The app restarts offline: the screen has nothing in memory
    mockGet.mockRejectedValue(new Error("Network Error"));
    const offline = await renderHook(() => useTicketPhotos("u1", "t1", null, true, false, []));
    await waitFor(() => expect(offline.result.current.before).toHaveLength(1));
    const shown = offline.result.current.before[0];
    expect(shown.thumbnailUrl).toBe("file:///doc/vrms-photos/a1.jpg");
    // Offline the full size link can't load; the viewer gets the saved file
    expect(shown.url).toBe("file:///doc/vrms-photos/a1.jpg");
    expect(mockGet).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
  });
});

describe("Start work's Before photo rule offline", () => {
  const start = { blockedBy: "beforePhoto" as const };

  it("a Before photo the server already has unblocks Start, from the photos kept on the phone", () => {
    expect(effectiveBlock(start, [], { BEFORE: 1, AFTER: 0 })).toBeNull();
    expect(effectiveBlock(start, [], { BEFORE: 0, AFTER: 2 })).toBe("beforePhoto");
    expect(effectiveBlock({ blockedBy: "afterPhoto" }, [], { BEFORE: 0, AFTER: 1 })).toBeNull();
  });

  it("an uploaded Before photo whose ticket read then fails still unblocks the cached ticket, and the failure is reported", async () => {
    const row: OutboxRow = {
      id: "r1",
      system: "vrms",
      owner_user_id: "u1",
      kind: "ticket.photo",
      target_id: "t1",
      payload: JSON.stringify({ group: "BEFORE", takenAt: "2026-12-11T01:00:00.000Z" }),
      base_status: null,
      file_path: "file:///p.jpg",
      state: "waiting",
      attempts: 0,
      next_try_at: "2026-12-11T00:00:00.000Z",
      last_error: null,
      created_at: "2026-12-11T00:00:01.000Z",
      updated_at: "2026-12-11T00:00:01.000Z",
    };
    const rows = [row];
    const photoSent = jest.fn(async () => undefined);
    const store: OutboxStore = {
      dueTickets: async () => (rows.length ? ["t1"] : []),
      waitingRows: async () => rows.filter((r) => r.state === "waiting"),
      markSending: async () => undefined,
      remove: async (r) => {
        rows.splice(rows.indexOf(r), 1);
      },
      retryLater: async () => undefined,
      notApplied: async () => undefined,
      saveDetail: jest.fn(async () => undefined),
      applyStep: async () => undefined,
      photoSent,
    };
    let reads = 0;
    const api = {
      readTicket: async () => {
        reads += 1;
        throw new Error("Network Error");
      },
      uploadPhoto: async () => undefined,
    } as unknown as ReplayApi;
    await replayPass("u1", store, api, new Date("2026-12-11T02:00:00.000Z"));
    expect(rows).toHaveLength(0);
    // Read twice (one retry), then the cached ticket is unblocked by hand
    expect(reads).toBe(2);
    expect(photoSent).toHaveBeenCalledWith("u1", "t1", "BEFORE", expect.any(Error));
    expect(store.saveDetail).not.toHaveBeenCalled();
  });
});

describe("withPhotoSent", () => {
  it("drops only the rule the sent group meets", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { withPhotoSent } = require("../logic/photos") as typeof import("../logic/photos");
    const ticket = {
      moves: [
        { to: "IN_PROGRESS", blockedBy: "beforePhoto" },
        { to: "FOR_VERIFICATION", blockedBy: "afterPhoto" },
      ],
    } as unknown as TicketDetail;
    expect(withPhotoSent(ticket, "BEFORE").moves.map((m) => m.blockedBy ?? null)).toEqual([null, "afterPhoto"]);
    expect(withPhotoSent(ticket, "AFTER").moves.map((m) => m.blockedBy ?? null)).toEqual(["beforePhoto", null]);
  });
});
