import * as SecureStore from "expo-secure-store";

import { clearDatabase, countUnsentMaintenance } from "../database/database";
import { clearOutbox } from "../vrms/repositories/outbox";
import { clearVrmsData } from "../vrms/repositories/ticketCache";
import { clearAllRecentSearches } from "../services/searchHistory";
import { clearUserData, prepareForUser, unsentChanges } from "../services/userData";

jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
  };
});
jest.mock("expo-file-system", () => ({ Paths: { cache: "cache" }, Directory: jest.fn(() => ({ exists: false, delete: jest.fn() })) }));
jest.mock("../database/database", () => ({ clearDatabase: jest.fn(), countUnsentMaintenance: jest.fn(async () => 0) }));
jest.mock("../vrms/repositories/outbox", () => ({
  waitingCount: jest.fn(async () => 2),
  refusedPhotoCount: jest.fn(async () => 1),
  clearOutbox: jest.fn(async () => undefined),
}));
jest.mock("../vrms/repositories/ticketCache", () => ({ clearVrmsData: jest.fn() }));
jest.mock("../vrms/screens", () => ({ clearVrmsPreferences: jest.fn() }));
jest.mock("../services/searchHistory", () => ({ clearAllRecentSearches: jest.fn() }));
jest.mock("expo-notifications", () => ({ dismissAllNotificationsAsync: jest.fn(async () => undefined), setBadgeCountAsync: jest.fn(async () => true), clearLastNotificationResponse: jest.fn() }));

test("a different person signing in on the same phone starts clean; the same person keeps their data", async () => {
  await prepareForUser("mech-juan");
  expect(clearDatabase).not.toHaveBeenCalled();

  await prepareForUser("mech-juan");
  expect(clearDatabase).not.toHaveBeenCalled();

  await prepareForUser("vrms-chief");
  expect(clearDatabase).toHaveBeenCalledTimes(1);
  expect(clearVrmsData).toHaveBeenCalledTimes(1);
  expect(clearAllRecentSearches).toHaveBeenCalledTimes(1);
  expect(await SecureStore.getItemAsync("mobile_last_user_id")).toBe("vrms-chief");
  expect(clearOutbox).toHaveBeenCalledWith("vrms-chief");
});

test("the last person's pushes leave the shade with their data, and their last tap is not followed", async () => {
  const Notifications = jest.requireMock("expo-notifications") as { dismissAllNotificationsAsync: jest.Mock; setBadgeCountAsync: jest.Mock; clearLastNotificationResponse: jest.Mock };
  await clearUserData();
  expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalled();
  expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled();
  expect(Notifications.setBadgeCountAsync).toHaveBeenCalledWith(0);
});

// Build 6 on a real phone: Android never answered the dismiss, so sign out, a person switch and the next app start hung
test("a phone that never answers about its notifications does not hold up sign out or the next sign in", async () => {
  const Notifications = jest.requireMock("expo-notifications") as { dismissAllNotificationsAsync: jest.Mock; setBadgeCountAsync: jest.Mock };
  Notifications.dismissAllNotificationsAsync.mockReturnValueOnce(new Promise(() => undefined));
  Notifications.setBadgeCountAsync.mockReturnValueOnce(new Promise(() => undefined));
  const stuck = new Promise((resolve) => setTimeout(() => resolve("stuck"), 500));
  expect(await Promise.race([clearUserData().then(() => "done"), stuck])).toBe("done");
});

test("a sign out nobody chose keeps unsent work orders; a chosen one, or nothing unsent, clears them", async () => {
  (clearDatabase as jest.Mock).mockClear();
  (countUnsentMaintenance as jest.Mock).mockResolvedValue(1);
  await clearUserData({ keepUnsentMaintenance: true });
  expect(clearDatabase).not.toHaveBeenCalled();
  await clearUserData();
  expect(clearDatabase).toHaveBeenCalledTimes(1);

  (countUnsentMaintenance as jest.Mock).mockResolvedValue(0);
  await clearUserData({ keepUnsentMaintenance: true });
  expect(clearDatabase).toHaveBeenCalledTimes(2);
});

test("the sign out warning counts unsent work orders, repairs changes and refused photos", async () => {
  (countUnsentMaintenance as jest.Mock).mockResolvedValue(3);
  expect(await unsentChanges("u1", true)).toBe(6);
  expect(await unsentChanges("u1", false)).toBe(3);
});
