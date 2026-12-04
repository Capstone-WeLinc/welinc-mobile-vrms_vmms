// Build 5, R14: a queued photo move or remove shows at once in the viewer and on the ticket.
import { withWaitingPhotoChanges } from "../logic/photos";

const photo = (id: string, kind = "VEHICLE_PHOTO") => ({ id, kind });
const row = (kind: string, payload: object, at = "2026-12-04T01:00:00.000Z") => ({ kind, payload: JSON.stringify(payload), created_at: at });

test("a waiting move regroups the photo and a waiting remove hides it", () => {
  const photos = [photo("a"), photo("b"), photo("c", "PROOF")];
  const shown = withWaitingPhotoChanges(photos, [
    row("photo.move", { attachmentId: "a", kind: "PROOF" }),
    row("photo.remove", { attachmentId: "c" }),
    row("ticket.step", { stepId: "s1" }),
  ]);
  expect(shown).toEqual([photo("a", "PROOF"), photo("b")]);
});

test("changes apply in the order they were made, and no change keeps the same list", () => {
  const photos = [photo("a")];
  const shown = withWaitingPhotoChanges(photos, [
    row("photo.move", { attachmentId: "a", kind: "VEHICLE_PHOTO" }, "2026-12-04T02:00:00.000Z"),
    row("photo.move", { attachmentId: "a", kind: "PROOF" }, "2026-12-04T01:00:00.000Z"),
  ]);
  expect(shown).toEqual([photo("a", "VEHICLE_PHOTO")]);
  expect(withWaitingPhotoChanges(photos, [])).toBe(photos);
});
