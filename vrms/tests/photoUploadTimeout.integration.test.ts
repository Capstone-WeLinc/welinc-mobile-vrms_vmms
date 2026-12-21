import { vrmsApi } from "../api/client";
import { liveApi } from "../sync/engine";

jest.mock("../api/client", () => ({ vrmsApi: { post: jest.fn(async () => ({})) } }));
jest.mock("../repositories/outbox", () => ({ outboxStore: {} }));
jest.mock("../ui/feedback", () => ({ haptic: {}, showToast: jest.fn() }));

test("a photo upload gets minutes, not the 15 seconds other requests get", async () => {
  await liveApi.uploadPhoto("t1", "file:///p.jpg", { group: "BEFORE", takenAt: "2026-12-21T00:00:00.000Z" } as never);
  expect(vrmsApi.post).toHaveBeenCalledWith("/vrms/repairs/t1/attachments", expect.anything(), expect.objectContaining({ timeout: 180_000 }));
});
