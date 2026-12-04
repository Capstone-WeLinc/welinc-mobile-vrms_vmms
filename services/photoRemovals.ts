import { isAxiosError } from "axios";

// B5: a removed Maintenance part photo leaves the screen at once and can be undone; the server's
// delete waits for the Undo time to pass. Each one is a sync_metadata row, so it also survives no
// connection and a closed app (the next sync sends it), and sign out clears it with the rest.

/** How long "Photo removed · Undo" shows. */
export const UNDO_MS = 5000;
/** After the toast has gone, so Undo never races the delete. */
export const REMOVE_AFTER_MS = UNDO_MS + 1000;

const PREFIX = "photoRemoval:";

export type RemovalStore = {
  runAsync: (sql: string, ...params: string[]) => Promise<{ changes: number }>;
  getAllAsync: <T>(sql: string, ...params: string[]) => Promise<T[]>;
};
type Removal = { orderId: string; attachmentId: string; after: number };

async function read(db: RemovalStore): Promise<Removal[]> {
  const rows = await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM sync_metadata WHERE key LIKE ?", `${PREFIX}%`);
  return rows.map((row) => ({ ...(JSON.parse(row.value) as Omit<Removal, "attachmentId">), attachmentId: row.key.slice(PREFIX.length) }));
}

export async function queuePhotoRemoval(db: RemovalStore, orderId: string, attachmentId: string, now = Date.now()): Promise<void> {
  await db.runAsync(
    "INSERT INTO sync_metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    PREFIX + attachmentId,
    JSON.stringify({ orderId, after: now + REMOVE_AFTER_MS }),
  );
}

/** False when the delete was already sent. */
export async function cancelPhotoRemoval(db: RemovalStore, attachmentId: string): Promise<boolean> {
  return (await db.runAsync("DELETE FROM sync_metadata WHERE key = ?", PREFIX + attachmentId)).changes > 0;
}

/** The photos waiting to be deleted: the screen leaves them out of the cached work order. */
export async function queuedPhotoRemovals(db: RemovalStore): Promise<Set<string>> {
  return new Set((await read(db)).map((removal) => removal.attachmentId));
}

/**
 * Sends the deletes whose Undo time has passed, and all of `orderId`'s (its submit closes the
 * photos). No connection or a server fault keeps the row for the next sync; a refusal drops it.
 * Returns the refused photos, which are still on the work order.
 */
export async function sendPhotoRemovals(
  db: RemovalStore,
  remove: (orderId: string, attachmentId: string) => Promise<unknown>,
  { orderId, now = Date.now() }: { orderId?: string; now?: number } = {},
): Promise<string[]> {
  const refused: string[] = [];
  for (const removal of await read(db)) {
    if (removal.after > now && removal.orderId !== orderId) continue;
    try {
      await remove(removal.orderId, removal.attachmentId);
    } catch (error) {
      const status = isAxiosError(error) ? error.response?.status : undefined;
      if (!status || status >= 500 || [401, 408, 429].includes(status)) continue;
      // 404: it is already gone
      if (status !== 404) refused.push(removal.attachmentId);
    }
    await cancelPhotoRemoval(db, removal.attachmentId);
    if (!refused.includes(removal.attachmentId)) await dropFromCache(db, removal);
  }
  return refused;
}

/** The saved copy forgets the photo too; unsent progress keeps its marks. */
async function dropFromCache(db: RemovalStore, { orderId, attachmentId }: Removal): Promise<void> {
  const [row] = await db.getAllAsync<{ workOrderProgress: string | null }>("SELECT workOrderProgress FROM maintenance_schedules WHERE id = ?", orderId);
  if (!row?.workOrderProgress) return;
  const progress = JSON.parse(row.workOrderProgress) as { partDetails?: Record<string, { attachments?: { id: string }[] }> };
  if (!progress.partDetails) return;
  const next = JSON.stringify({ ...progress, partDetails: withoutPhotos(progress.partDetails, new Set([attachmentId])) });
  // Only over the copy just read: a save in between wins
  await db.runAsync("UPDATE maintenance_schedules SET workOrderProgress = ? WHERE id = ? AND workOrderProgress = ?", next, orderId, row.workOrderProgress);
}

/** A work order's parts without these photos. */
export function withoutPhotos<T extends { attachments?: { id: string }[] }>(partDetails: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(partDetails).map(([itemId, entry]) => [
      itemId,
      Array.isArray(entry?.attachments) ? { ...entry, attachments: entry.attachments.filter((file) => !ids.has(file.id)) } : entry,
    ]),
  );
}
