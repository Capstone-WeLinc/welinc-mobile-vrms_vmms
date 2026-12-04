import { AxiosError, AxiosHeaders } from "axios";
import { REMOVE_AFTER_MS, cancelPhotoRemoval, queuePhotoRemoval, queuedPhotoRemovals, sendPhotoRemovals, type RemovalStore } from "../services/photoRemovals";

const refusedWith = (status?: number) => {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError("no", undefined, config, undefined, status ? { status, statusText: "", headers: {}, config, data: null } : undefined);
};

/** The two tables the queue touches, by statement. */
function store() {
  const meta = new Map<string, string>();
  const orders = new Map([["o1", JSON.stringify({ _syncPending: true, partDetails: { i1: { attachments: [{ id: "a" }, { id: "b" }] } } })]]);
  const db: RemovalStore = {
    runAsync: async (sql, ...params) => {
      if (sql.startsWith("INSERT")) meta.set(params[0], params[1]);
      else if (sql.startsWith("DELETE")) return { changes: meta.delete(params[0]) ? 1 : 0 };
      else if (orders.get(params[1]) === params[2]) orders.set(params[1], params[0]);
      return { changes: 1 };
    },
    getAllAsync: async <T,>(sql: string, ...params: string[]) =>
      (sql.includes("sync_metadata") ? [...meta].map(([key, value]) => ({ key, value })) : [{ workOrderProgress: orders.get(params[0]) }]) as T[],
  };
  return { db, saved: () => JSON.parse(orders.get("o1")!) };
}

test("a removed photo waits out its Undo time, then goes from the server and the saved copy", async () => {
  const { db, saved } = store();
  const remove = jest.fn().mockResolvedValue(undefined);
  await queuePhotoRemoval(db, "o1", "a", 0);
  await sendPhotoRemovals(db, remove, { now: REMOVE_AFTER_MS - 1 });
  expect(remove).not.toHaveBeenCalled();
  await sendPhotoRemovals(db, remove, { now: REMOVE_AFTER_MS });
  expect(remove).toHaveBeenCalledWith("o1", "a");
  expect(saved()).toEqual({ _syncPending: true, partDetails: { i1: { attachments: [{ id: "b" }] } } });
  expect(await cancelPhotoRemoval(db, "a")).toBe(false);
});

test("Undo keeps the photo, and a submit sends its work order's removals at once", async () => {
  const { db } = store();
  const remove = jest.fn().mockResolvedValue(undefined);
  await queuePhotoRemoval(db, "o1", "a", 0);
  await queuePhotoRemoval(db, "o1", "b", 0);
  expect(await cancelPhotoRemoval(db, "a")).toBe(true);
  await sendPhotoRemovals(db, remove, { orderId: "o1", now: 0 });
  expect(remove.mock.calls).toEqual([["o1", "b"]]);
});

test("no connection keeps it for the next sync; a refusal gives the photo back", async () => {
  const { db, saved } = store();
  await queuePhotoRemoval(db, "o1", "a", 0);
  expect(await sendPhotoRemovals(db, () => Promise.reject(refusedWith()))).toEqual([]);
  expect((await queuedPhotoRemovals(db)).has("a")).toBe(true);
  expect(await sendPhotoRemovals(db, () => Promise.reject(refusedWith(403)))).toEqual(["a"]);
  expect((await queuedPhotoRemovals(db)).size).toBe(0);
  expect(saved().partDetails.i1.attachments).toHaveLength(2);
});
