import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { NotificationsScreen } from "../screens/NotificationsScreen";

// These render the whole Inbox; under the full parallel run they can pass 5 s on a busy machine
jest.setTimeout(20000);

jest.mock("../components/MobilePageHeader", () => ({
  MobilePageHeader: () => null,
}));

function props(onRefresh = jest.fn()) {
  return {
    notifications: [],
    loading: false,
    error: null,
    onRefresh,
    onOpen: jest.fn(),
  };
}

test("supports mark-all-read and loading an older inbox page", async () => {
  const onMarkAllRead = jest.fn().mockResolvedValue(undefined);
  const onLoadMore = jest.fn().mockResolvedValue(undefined);
  const view = await render(
    <NotificationsScreen
      {...props()}
      unreadCount={4}
      hasMore
      onMarkAllRead={onMarkAllRead}
      onLoadMore={onLoadMore}
    />,
  );

  await fireEvent.press(view.getByRole("button", { name: "Mark all notifications as read" }));
  await fireEvent.press(view.getByRole("button", { name: "Load older notifications" }));
  await waitFor(() => {
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});

const overdue = {
  id: "n1",
  scheduleId: "s1",
  kind: "OVERDUE" as const,
  message: "Oil change is overdue.",
  title: "Overdue",
  createdAt: "2026-12-01T08:00:00.000Z",
  readAt: null,
  source: "maintenance" as const,
  category: "MAINTENANCE" as const,
  actionTarget: null,
};

test("a Maintenance row shows its vehicle's plate, and older rows load near the end of the list", async () => {
  const onLoadMore = jest.fn();
  const view = await render(
    <NotificationsScreen {...props()} notifications={[overdue]} plates={{ s1: "NCX 3359" }} hasMore onLoadMore={onLoadMore} />,
  );
  expect(view.getByText("NCX 3359")).toBeTruthy();

  const scrollTo = (y: number) =>
    fireEvent.scroll(view.getByTestId("notifications-scroll-view"), {
      nativeEvent: { contentOffset: { y, x: 0 }, contentSize: { height: 3000, width: 390 }, layoutMeasurement: { height: 700, width: 390 } },
    });
  await scrollTo(100);
  expect(onLoadMore).not.toHaveBeenCalled();
  await scrollTo(2100);
  expect(onLoadMore).toHaveBeenCalledTimes(1);
});

test("an empty Inbox shows skeleton rows while loading, then says nothing is new", async () => {
  const view = await render(<NotificationsScreen {...props()} loading />);
  expect(view.getByLabelText("Loading")).toBeTruthy();
  expect(view.queryByText("Nothing new")).toBeNull();
  await view.rerender(<NotificationsScreen {...props()} />);
  expect(view.getByText("Nothing new")).toBeTruthy();
});

test("refreshes notifications on pull-to-refresh", async () => {
  const onRefresh = jest.fn().mockResolvedValue(undefined);
  const view = await render(<NotificationsScreen {...props(onRefresh)} />);

  await act(async () => view.getByTestId("notifications-scroll-view").props.refreshControl.props.onRefresh());

  await waitFor(() => {
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(view.getByTestId("notifications-scroll-view").props.refreshControl.props.refreshing).toBe(false);
  });
});

test("ends pull-to-refresh state when notification refresh rejects", async () => {
  const onRefresh = jest.fn().mockRejectedValue(new Error("Unable to refresh notifications."));
  const onLoadingChange = jest.fn();
  const view = await render(
    <NotificationsScreen {...props(onRefresh)} onLoadingChange={onLoadingChange} />,
  );

  const scrollView = view.getByTestId("notifications-scroll-view");
  await act(async () => scrollView.props.refreshControl.props.onRefresh());

  await waitFor(() => {
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(view.getByTestId("notifications-scroll-view").props.refreshControl.props.refreshing).toBe(false);
    expect(onLoadingChange).toHaveBeenCalledWith(true);
    expect(onLoadingChange).toHaveBeenLastCalledWith(false);
  });
});

test("ignores a second pull-to-refresh gesture while the first refresh is pending", async () => {
  let finishRefresh!: () => void;
  const onRefresh = jest.fn(() => new Promise<void>((resolve) => { finishRefresh = resolve; }));
  const onLoadingChange = jest.fn();
  const view = await render(
    <NotificationsScreen {...props(onRefresh)} onLoadingChange={onLoadingChange} />,
  );

  const refresh = () => view.getByTestId("notifications-scroll-view").props.refreshControl.props.onRefresh();
  await act(async () => refresh());
  await act(async () => refresh());

  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(onLoadingChange.mock.calls.filter(([loading]) => loading === true)).toHaveLength(1);
  expect(view.getByTestId("notifications-scroll-view").props.refreshControl.props.refreshing).toBe(true);

  await act(async () => finishRefresh());
  await waitFor(() => {
    expect(view.getByTestId("notifications-scroll-view").props.refreshControl.props.refreshing).toBe(false);
    expect(onLoadingChange).toHaveBeenLastCalledWith(false);
  });
});

test("a chief's waiting fuel approvals are one row that opens their screen, and no row when none wait", async () => {
  const onOpen = jest.fn();
  const waiting = {
    id: "fuel-1", status: "OPEN", severity: "CRITICAL", efficiency: 2.4, rollingAverage: 6.8, note: null, acknowledgedAt: null,
    vehicle: { plateNumber: "ABC-1234" },
  };
  const source = { pending: [waiting], loading: false, error: null, refresh: jest.fn() };
  const view = await render(<NotificationsScreen {...props()} fuel={{ source, onOpen }} />);

  await fireEvent.press(view.getByRole("button", { name: "Fuel approvals. 1 critical anomaly to acknowledge" }));
  expect(onOpen).toHaveBeenCalledTimes(1);

  await view.rerender(<NotificationsScreen {...props()} fuel={{ source: { ...source, pending: [] }, onOpen }} />);
  expect(view.queryByText("Fuel approvals")).toBeNull();
});

test("a row opened from New leaves New as soon as it reads as read", async () => {
  const onOpen = jest.fn();
  const view = await render(<NotificationsScreen {...props()} notifications={[overdue]} unreadCount={1} onOpen={onOpen} />);
  expect(view.getByText("New")).toBeTruthy();

  await fireEvent.press(view.getByRole("button", { name: /^Unread\. Overdue/ }));
  expect(onOpen).toHaveBeenCalledWith(overdue);
  await view.rerender(<NotificationsScreen {...props()} notifications={[{ ...overdue, readAt: "2026-12-01T09:00:00.000Z" }]} unreadCount={0} onOpen={onOpen} />);
  expect(view.queryByText("New")).toBeNull();
});

test("a ticket's earlier updates open as a timeline under it and close with Hide", async () => {
  const item = (id: string, title: string, createdAt: string) => ({
    id, source: "vrms" as const, type: "ticket.updated", title, message: `${title} message`, severity: "INFO", isRead: true, readAt: createdAt,
    createdAt, actorName: null, repairTicketId: "t1", actionTarget: null,
  });
  const latest = item("i2", "Sent back", "2026-12-01T09:00:00.000Z");
  const group = { key: "t1", ticket: { id: "t1", repairNumber: "R-1", plate: "ABC 123" }, latest, items: [latest, item("i1", "Assigned", "2026-12-01T08:00:00.000Z")], itemCount: 2, unreadCount: 0 };
  const inbox = {
    groups: [group], hasMore: false, loading: false, loadingMore: false, error: null, fromCache: false, unreadGroups: 0,
    refresh: jest.fn(), loadMore: jest.fn(), markTicketRead: jest.fn(), markAllRead: jest.fn(), undo: jest.fn(), loadGroupItems: jest.fn(),
  };
  const view = await render(
    <NotificationsScreen {...props()} vrms={{ inbox, onOpen: jest.fn(), eventName: (_type: string, title: string) => title }} />,
  );

  expect(view.queryByText("Assigned")).toBeNull();
  await fireEvent.press(view.getByRole("button", { name: "Show 1 earlier update" }));
  expect(view.getByText("Assigned")).toBeTruthy();
  await fireEvent.press(view.getByRole("button", { name: "Hide earlier updates" }));
  expect(view.queryByText("Assigned")).toBeNull();
});

function repairInbox() {
  const latest = {
    id: "i9", source: "vrms" as const, type: "ticket.updated", title: "Sent back", message: "Sent back message", severity: "INFO", isRead: true,
    readAt: "2026-12-01T09:00:00.000Z", createdAt: "2026-12-01T09:00:00.000Z", actorName: null, repairTicketId: "t9", actionTarget: null,
  };
  const group = { key: "t9", ticket: { id: "t9", repairNumber: "R-9", plate: "ABC 999" }, latest, items: [latest], itemCount: 1, unreadCount: 0 };
  return {
    groups: [group], hasMore: false, loading: false, loadingMore: false, error: null, fromCache: false, unreadGroups: 0,
    refresh: jest.fn(), loadMore: jest.fn(), markTicketRead: jest.fn(), markAllRead: jest.fn(), undo: jest.fn(), loadGroupItems: jest.fn(),
  };
}

test("rows name their system only for a person with both systems (S8)", async () => {
  const vrms = { inbox: repairInbox(), onOpen: jest.fn(), eventName: (_type: string, title: string) => title };
  const view = await render(<NotificationsScreen {...props()} showVmms={false} vrms={vrms} />);
  expect(view.getByText("Sent back message")).toBeTruthy();
  expect(view.queryByText("Repair")).toBeNull();
  await view.rerender(<NotificationsScreen {...props()} showVmms vrms={vrms} />);
  expect(view.getByText("Repair")).toBeTruthy();
});

test("a section head folds its rows and keeps the count, and stays folded for the session (S5)", async () => {
  const vrms = { inbox: repairInbox(), onOpen: jest.fn(), eventName: (_type: string, title: string) => title };
  const view = await render(<NotificationsScreen {...props()} showVmms={false} vrms={vrms} />);
  await fireEvent.press(view.getByRole("button", { name: /1 update\. Hide$/ }));
  expect(view.queryByText("Sent back message")).toBeNull();
  // A fresh mount, as when the Inbox tab is opened again
  await view.rerender(<NotificationsScreen key="again" {...props()} showVmms={false} vrms={vrms} />);
  expect(view.queryByText("Sent back message")).toBeNull();
  await fireEvent.press(view.getByRole("button", { name: /1 update\. Show$/ }));
  expect(view.getByText("Sent back message")).toBeTruthy();
});

test("a person without Maintenance never sees Maintenance rows, even ones left from an earlier session", async () => {
  const view = await render(<NotificationsScreen {...props()} notifications={[overdue]} showVmms={false} />);
  expect(view.queryByText("Oil change is overdue.")).toBeNull();
});
