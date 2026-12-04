import { act, render, waitFor } from "@testing-library/react-native";
import { useEffect } from "react";
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationInboxPage,
} from "../services/NotificationService";
import { useNotifications } from "../services/useNotifications";

jest.mock("../services/NotificationService", () => ({
  getNotifications: jest.fn(),
  markAllNotificationsRead: jest.fn(),
  markNotificationRead: jest.fn(),
}));

const mockedGetNotifications = jest.mocked(getNotifications);
const mockedMarkNotificationRead = jest.mocked(markNotificationRead);
const mockedMarkAllNotificationsRead = jest.mocked(markAllNotificationsRead);
let currentState: ReturnType<typeof useNotifications> | null = null;

function NotificationsHookHarness({ userId }: { userId: string | undefined }) {
  const state = useNotifications(userId);
  useEffect(() => {
    currentState = state;
  }, [state]);
  return null;
}

function getCurrentState() {
  if (!currentState) throw new Error("The notification hook has not rendered.");
  return currentState;
}

function notification(id: string, createdAt = "2026-11-28T01:00:00.000Z", readAt: string | null = null) {
  return {
    id,
    source: "general" as const,
    kind: "FUEL_ANOMALY" as const,
    category: "FUEL" as const,
    title: "Fuel efficiency anomaly",
    message: "A fuel anomaly needs review.",
    createdAt,
    readAt,
    actionTarget: { type: "FUEL_MANAGEMENT", id },
  };
}

function page(id: string): NotificationInboxPage {
  return {
    items: [notification(id)],
    nextCursor: null,
    counts: { total: 1, unread: 1 },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  currentState = null;
  mockedMarkAllNotificationsRead.mockResolvedValue(undefined);
});

test("hides the previous account inbox immediately and ignores its stale response", async () => {
  const firstUserPage = deferred<NotificationInboxPage>();
  const secondUserPage = deferred<NotificationInboxPage>();
  mockedGetNotifications
    .mockReturnValueOnce(firstUserPage.promise)
    .mockReturnValueOnce(secondUserPage.promise);

  const view = await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(mockedGetNotifications).toHaveBeenCalledTimes(1));

  await act(async () => view.rerender(<NotificationsHookHarness userId="user-b" />));
  expect(getCurrentState().notifications).toEqual([]);
  expect(getCurrentState().unreadCount).toBe(0);
  await waitFor(() => expect(mockedGetNotifications).toHaveBeenCalledTimes(2));

  await act(async () => firstUserPage.resolve(page("user-a-notification")));
  expect(getCurrentState().notifications).toEqual([]);

  await act(async () => secondUserPage.resolve(page("user-b-notification")));
  expect(getCurrentState().notifications.map((item) => item.id)).toEqual([
    "user-b-notification",
  ]);

  await act(async () => view.rerender(<NotificationsHookHarness userId={undefined} />));
  expect(getCurrentState().notifications).toEqual([]);
  expect(getCurrentState().unreadCount).toBe(0);
});

test("keeps a failed mark-read retryable and clears the error after retry succeeds", async () => {
  const item = notification("notification-1");
  mockedGetNotifications.mockResolvedValue(page(item.id));
  mockedMarkNotificationRead
    .mockRejectedValueOnce(new Error("Read update failed"))
    .mockResolvedValueOnce(true);

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));

  await act(async () => getCurrentState().markRead(item));
  expect(getCurrentState().error).toContain("Unable to mark notification as read");
  expect(getCurrentState().notifications[0].readAt).toBeNull();
  expect(getCurrentState().unreadCount).toBe(1);

  await act(async () => getCurrentState().markRead(item));
  expect(getCurrentState().error).toBeNull();
  expect(getCurrentState().notifications[0].readAt).not.toBeNull();
  expect(getCurrentState().unreadCount).toBe(0);
  expect(mockedMarkNotificationRead).toHaveBeenCalledTimes(2);
});

test("a notification reads as read at once, before the server answers", async () => {
  const item = notification("notification-1");
  mockedGetNotifications.mockResolvedValue(page(item.id));
  let answer!: (value: boolean) => void;
  mockedMarkNotificationRead.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));

  let pending!: Promise<void>;
  await act(async () => { pending = getCurrentState().markRead(item); });
  expect(getCurrentState().notifications[0].readAt).not.toBeNull();
  expect(getCurrentState().unreadCount).toBe(0);
  await act(async () => { answer(true); await pending; });
  expect(getCurrentState().notifications[0].readAt).not.toBeNull();
});

test("keeps loaded older rows while polling and refreshes the server counts", async () => {
  const first = notification("first", "2026-11-28T02:00:00.000Z");
  const older = notification("older", "2026-11-27T01:00:00.000Z");
  const latest = notification("latest", "2026-11-29T01:00:00.000Z");
  mockedGetNotifications
    .mockResolvedValueOnce({ items: [first], nextCursor: "older-page", counts: { total: 2, unread: 2 } })
    .mockResolvedValueOnce({ items: [older], nextCursor: null, counts: { total: 2, unread: 2 } })
    .mockResolvedValueOnce({ items: [latest, first], nextCursor: "newer-older-page", counts: { total: 3, unread: 3 } });

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications.map((item) => item.id)).toEqual(["first"]));
  await act(async () => getCurrentState().loadMore());
  expect(getCurrentState().notifications.map((item) => item.id)).toEqual(["first", "older"]);

  await act(async () => getCurrentState().refresh());
  expect(getCurrentState().notifications.map((item) => item.id)).toEqual(["latest", "first", "older"]);
  expect(getCurrentState().unreadCount).toBe(3);
  expect(getCurrentState().totalCount).toBe(3);
});

test("deduplicates repeated rows within a retried page", async () => {
  const first = notification("first", "2026-11-28T02:00:00.000Z");
  const older = notification("older", "2026-11-27T01:00:00.000Z");
  mockedGetNotifications
    .mockResolvedValueOnce({ items: [first], nextCursor: "older-page", counts: { total: 2, unread: 2 } })
    .mockResolvedValueOnce({ items: [older, older], nextCursor: null, counts: { total: 2, unread: 2 } });

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));
  await act(async () => getCurrentState().loadMore());
  expect(getCurrentState().notifications.map((item) => item.id)).toEqual(["first", "older"]);
});

test("reconciles an already-read result with the server count", async () => {
  const item = notification("notification-1");
  const readItem = notification("notification-1", item.createdAt, item.createdAt);
  mockedGetNotifications
    .mockResolvedValueOnce(page(item.id))
    .mockResolvedValueOnce({ items: [readItem], nextCursor: null, counts: { total: 1, unread: 0 } });
  mockedMarkNotificationRead.mockResolvedValueOnce(false);

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));
  await act(async () => getCurrentState().markRead(item));
  await waitFor(() => expect(getCurrentState().unreadCount).toBe(0));
  expect(getCurrentState().notifications[0].readAt).not.toBeNull();
});

test("does not let a stale refresh undo a successful read", async () => {
  const item = notification("notification-1");
  const stalePage = deferred<NotificationInboxPage>();
  mockedGetNotifications
    .mockResolvedValueOnce(page(item.id))
    .mockReturnValueOnce(stalePage.promise);
  mockedMarkNotificationRead.mockResolvedValueOnce(true);

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));
  let staleRefresh!: Promise<void>;
  await act(async () => { staleRefresh = getCurrentState().refresh(); });
  await act(async () => getCurrentState().markRead(item));
  await act(async () => { stalePage.resolve(page(item.id)); await staleRefresh; });
  expect(getCurrentState().notifications[0].readAt).not.toBeNull();
  expect(getCurrentState().unreadCount).toBe(0);
});

test("ignores duplicate taps on the same unread notification", async () => {
  const item = notification("notification-1");
  mockedGetNotifications.mockResolvedValue(page(item.id));
  const response = deferred<boolean>();
  mockedMarkNotificationRead.mockReturnValueOnce(response.promise);

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));
  let first!: Promise<void>;
  await act(async () => { first = getCurrentState().markRead(item); });
  await act(async () => getCurrentState().markRead(item));
  expect(mockedMarkNotificationRead).toHaveBeenCalledTimes(1);
  expect(getCurrentState().unreadCount).toBe(0);
  await act(async () => { response.resolve(true); await first; });
});

test("rolls back a failed single-read when a concurrent mark-all request also fails", async () => {
  const item = notification("notification-1");
  mockedGetNotifications.mockResolvedValue(page(item.id));
  let rejectRead!: (reason: Error) => void;
  mockedMarkNotificationRead.mockReturnValueOnce(new Promise((_, reject) => { rejectRead = reject; }));
  mockedMarkAllNotificationsRead.mockRejectedValueOnce(new Error("Mark all failed"));

  await render(<NotificationsHookHarness userId="user-a" />);
  await waitFor(() => expect(getCurrentState().notifications).toHaveLength(1));
  let pendingRead!: Promise<void>;
  await act(async () => { pendingRead = getCurrentState().markRead(item); });
  await act(async () => getCurrentState().markAllRead());
  await act(async () => { rejectRead(new Error("Read failed")); await pendingRead; });

  expect(getCurrentState().notifications[0].readAt).toBeNull();
  expect(getCurrentState().unreadCount).toBe(1);
});
