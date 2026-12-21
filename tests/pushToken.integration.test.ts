import * as Notifications from "expo-notifications";

import { dropPushToken, finishPushTokenDrop } from "../services/pushToken";

jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
  };
});
jest.mock("expo-notifications", () => ({
  setAutoServerRegistrationEnabledAsync: jest.fn(async () => undefined),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
}));

const unregister = Notifications.unregisterForNotificationsAsync as jest.Mock;

test("an offline sign out owes the drop until a later try succeeds, then nothing more", async () => {
  unregister.mockRejectedValueOnce(new Error("offline"));
  await dropPushToken();
  expect(Notifications.setAutoServerRegistrationEnabledAsync).toHaveBeenCalledWith(false);

  expect(await finishPushTokenDrop()).toBe(true);
  expect(unregister).toHaveBeenCalledTimes(2);

  expect(await finishPushTokenDrop()).toBe(true);
  expect(unregister).toHaveBeenCalledTimes(2);
});

test("while the drop is still owed, it says so, so no new token is registered over it", async () => {
  unregister.mockRejectedValue(new Error("offline"));
  await dropPushToken();
  expect(await finishPushTokenDrop()).toBe(false);
});
