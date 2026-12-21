import * as SecureStore from "expo-secure-store";
import { Directory, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";

import { clearDatabase, countUnsentMaintenance } from "../database/database";
import { clearOutbox, refusedPhotoCount, waitingCount } from "../vrms/repositories/outbox";
import { clearPhotoFiles } from "../vrms/repositories/photoFiles";
import { clearVrmsData } from "../vrms/repositories/ticketCache";
import { clearVrmsPreferences } from "../vrms/screens";
import { clearClockState } from "../vrms/sync/clockStore";
import { clearAllRecentSearches } from "./searchHistory";

// Row 76: one person's data never shows to the next one on the same phone. What the app keeps:
// - SecureStore: tokens, the signed in user, audiences and roles (clearStoredSession on sign
//   out), plus the device's push token and the PDF folder choice, which belong to the phone.
// - vmms_mobile.db: Maintenance work orders with their saved progress, vehicles, checklists,
//   sync times and recent searches; VRMS tickets, transfer requests, known fixes, its inbox and
//   list copies, and the offline queue (sync_outbox, kept per owner: its sign out warns first).
// - Files: the queue's photos (go with their rows), opened Maintenance attachments (the cache
//   folder below), saved VRMS ticket photos (vrms-photos), and PDFs the person saved on purpose (kept).
// - The notification shade: their pushes still showing, and the last tap the app has not followed.
// Memory: the screens and hooks start over with the new person (App.tsx).

/** Where an opened Maintenance attachment is written, so sign out can delete them all. */
export function attachmentCacheDirectory(): Directory {
  return new Directory(Paths.cache, "vmms-attachments");
}

const LAST_USER_KEY = "mobile_last_user_id";

/**
 * Everything kept for the person signed in, except their unsent changes. `keepUnsentMaintenance` is
 * for a sign out the person did not choose: the Maintenance database stays while it holds unsent
 * work, hidden behind sign in, and goes when a different person signs in (prepareForUser).
 */
export async function clearUserData({ keepUnsentMaintenance = false } = {}): Promise<void> {
  const keep = keepUnsentMaintenance && (await countUnsentMaintenance().catch(() => 0)) > 0;
  if (!keep) await clearDatabase();
  await clearVrmsData();
  await clearAllRecentSearches();
  clearVrmsPreferences();
  clearClockState();
  clearShownNotifications();
  clearPhotoFiles();
  try {
    const attachments = attachmentCacheDirectory();
    if (attachments.exists) attachments.delete();
  } catch {
    // A cache folder the system already cleared
  }
}

/**
 * S4: a signed out phone, or the next person, never shows or opens the last person's pushes.
 * Started, never waited for: Android answers a dismiss through a broadcast that some phones never
 * send back, and waiting for it left sign out, a person switch and the next app start stuck.
 */
function clearShownNotifications(): void {
  // Each on its own: one the phone refuses (no badge support) never keeps the others from running
  for (const step of [
    () => Notifications.clearLastNotificationResponse(),
    () => Notifications.dismissAllNotificationsAsync(),
    () => Notifications.setBadgeCountAsync(0),
  ]) {
    void Promise.resolve().then(step).catch(() => undefined);
  }
}

/** What signing out would lose: changes still waiting to send, and refused photos still kept. */
export async function unsentChanges(userId: string, holdsVrms: boolean): Promise<number> {
  const [maintenance, repairs, photos] = await Promise.all([
    countUnsentMaintenance(),
    holdsVrms ? waitingCount(userId) : 0,
    holdsVrms ? refusedPhotoCount(userId) : 0,
  ]);
  return maintenance + repairs + photos;
}

/** On every sign in and session restore: a different person than last time starts clean. */
export async function prepareForUser(userId: string): Promise<void> {
  const last = await SecureStore.getItemAsync(LAST_USER_KEY);
  if (last && last !== userId) {
    await clearUserData();
    // Their queue and photos too: the queue's own cleanup only runs for someone who holds VRMS
    await clearOutbox(userId).catch(() => undefined);
  }
  if (last !== userId) await SecureStore.setItemAsync(LAST_USER_KEY, userId);
}
