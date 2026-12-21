import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

// A sign out that could not reach a server leaves this phone registered there, so the pushes keep
// coming. The phone then drops its own push token, which needs no sign in: the server sees a dead
// token. With no connection the drop waits, marked here, and is retried.

/** Belongs to the phone, not the person, so sign out keeps it. */
const PENDING_KEY = "push_token_drop_pending";
const DROP_TIMEOUT_MS = 5000;

let running: Promise<boolean> | null = null;

async function drop(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Off first: Expo would otherwise give the same push address to the phone's next token
    await Notifications.setAutoServerRegistrationEnabledAsync(false);
    await Promise.race([
      Notifications.unregisterForNotificationsAsync(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), DROP_TIMEOUT_MS);
      }),
    ]);
    await SecureStore.deleteItemAsync(PENDING_KEY);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Finishes a drop that is still owed. False while it is: a phone must not register a token that
 * this drop could delete later.
 */
export async function finishPushTokenDrop(): Promise<boolean> {
  if (!running) {
    if (!(await SecureStore.getItemAsync(PENDING_KEY).catch(() => null))) return true;
    running ??= drop().finally(() => {
      running = null;
    });
  }
  return running;
}

/** Sign out that a server never heard of: stop this phone receiving, now or once it is online. */
export async function dropPushToken(): Promise<void> {
  await SecureStore.setItemAsync(PENDING_KEY, "1").catch(() => undefined);
  await finishPushTokenDrop();
}
