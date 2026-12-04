import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type MaintenanceNotification,
} from "./NotificationService";

function mergePages(current: MaintenanceNotification[], incoming: MaintenanceNotification[]) {
  const items = new Map<string, MaintenanceNotification>();
  for (const item of [...current, ...incoming]) items.set(`${item.source}:${item.id}`, item);
  return [...items.values()].sort((left, right) =>
    Date.parse(right.createdAt) - Date.parse(left.createdAt)
    || right.id.localeCompare(left.id)
    || left.source.localeCompare(right.source),
  );
}

export function useNotifications(userId: string | undefined) {
  const [notifications, setNotifications] = useState<MaintenanceNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [stateUserId, setStateUserId] = useState(userId);
  const currentUser = useRef(userId);
  const inFlight = useRef<string | null>(null);
  const refreshPending = useRef(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const requestSequence = useRef(0);
  const requestRevision = useRef(0);
  const readAllRevision = useRef(0);
  const pendingReads = useRef(new Set<string>());
  const completedReads = useRef(new Set<string>());
  const markingAll = useRef(false);

  const refresh = useCallback(async () => {
    if (!userId) return;
    if (inFlight.current) {
      refreshPending.current = true;
      return;
    }
    const requestId = `${userId}:refresh:${++requestSequence.current}`;
    const revision = requestRevision.current;
    inFlight.current = requestId;
    setLoading(true);
    try {
      const page = await getNotifications();
      if (currentUser.current !== userId || requestRevision.current !== revision) return;
      setNotifications((current) => mergePages(current, page.items));
      setNextCursor(page.nextCursor);
      setUnreadCount(page.counts.unread);
      setTotalCount(page.counts.total);
      setError(null);
    } catch {
      if (currentUser.current === userId && requestRevision.current === revision) {
        setError("Unable to refresh notifications. Check your connection and pull down to retry.");
      }
    } finally {
      if (currentUser.current === userId) setLoading(false);
      if (inFlight.current === requestId) {
        inFlight.current = null;
        if (refreshPending.current && currentUser.current === userId) {
          refreshPending.current = false;
          void refreshRef.current();
        }
      }
    }
  }, [userId]);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  const loadMore = useCallback(async () => {
    if (!userId || !nextCursor || inFlight.current) return;
    const requestId = `${userId}:more:${++requestSequence.current}`;
    const revision = requestRevision.current;
    inFlight.current = requestId;
    setLoadingMore(true);
    try {
      const page = await getNotifications(nextCursor);
      if (currentUser.current !== userId || requestRevision.current !== revision) return;
      setNotifications((current) => mergePages(current, page.items));
      setNextCursor(page.nextCursor);
      setUnreadCount(page.counts.unread);
      setTotalCount(page.counts.total);
      setError(null);
    } catch {
      if (currentUser.current === userId && requestRevision.current === revision) {
        setError("Unable to load older notifications. Please retry.");
      }
    } finally {
      if (currentUser.current === userId) setLoadingMore(false);
      if (inFlight.current === requestId) {
        inFlight.current = null;
        if (refreshPending.current && currentUser.current === userId) {
          refreshPending.current = false;
          void refreshRef.current();
        }
      }
    }
  }, [nextCursor, userId]);

  useEffect(() => {
    const userChanged = currentUser.current !== userId;
    currentUser.current = userId;
    inFlight.current = null;
    refreshPending.current = false;
    pendingReads.current.clear();
    completedReads.current.clear();
    markingAll.current = false;
    if (userChanged) {
      setStateUserId(userId);
      requestRevision.current += 1;
      readAllRevision.current += 1;
    }
    // Drop the previous user's notifications before loading the new user's data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotifications([]);
    setNextCursor(null);
    setUnreadCount(0);
    setTotalCount(0);
    setError(null);
    setLoading(false);
    setLoadingMore(false);
    if (!userId) return;
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 15_000);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      clearInterval(interval);
      appState.remove();
    };
  }, [userId, refresh]);

  // Read at once on the phone, so the row leaves New as it opens; put it back if the server refuses.
  const markRead = async (notification: MaintenanceNotification) => {
    if (!userId || notification.readAt) return;
    const key = `${notification.source}:${notification.id}`;
    if (pendingReads.current.has(key) || completedReads.current.has(key)) return;
    pendingReads.current.add(key);
    requestRevision.current += 1;
    const readAllAtStart = readAllRevision.current;
    const sameItem = (item: MaintenanceNotification) => item.id === notification.id && item.source === notification.source;
    const at = new Date().toISOString();
    setNotifications((items) => items.map((item) => (sameItem(item) ? { ...item, readAt: item.readAt ?? at } : item)));
    setUnreadCount((count) => Math.max(0, count - 1));
    try {
      const updated = await markNotificationRead(notification.id, notification.source);
      if (currentUser.current !== userId) return;
      completedReads.current.add(key);
      setError(null);
      if (!updated) void refresh();
    } catch {
      if (currentUser.current !== userId) return;
      if (readAllRevision.current === readAllAtStart) {
        setNotifications((items) => items.map((item) => (sameItem(item) && item.readAt === at ? { ...item, readAt: null } : item)));
        setUnreadCount((count) => Math.min(totalCount, count + 1));
      }
      setError("Unable to mark notification as read. Please retry.");
    } finally {
      pendingReads.current.delete(key);
    }
  };

  const markAllRead = async () => {
    if (!userId || markingAll.current) return;
    markingAll.current = true;
    requestRevision.current += 1;
    try {
      await markAllNotificationsRead();
      if (currentUser.current !== userId) return;
      readAllRevision.current += 1;
      const readAt = new Date().toISOString();
      for (const item of notifications) completedReads.current.add(`${item.source}:${item.id}`);
      setNotifications((items) => items.map((item) => ({ ...item, readAt: item.readAt ?? readAt })));
      setUnreadCount(0);
      setError(null);
      void refresh();
    } catch {
      if (currentUser.current === userId) setError("Unable to mark notifications as read. Please retry.");
    } finally {
      markingAll.current = false;
    }
  };

  const hasCurrentUserData = stateUserId === userId;
  return {
    notifications: hasCurrentUserData ? notifications : [],
    loading: hasCurrentUserData ? loading : Boolean(userId),
    loadingMore: hasCurrentUserData && loadingMore,
    error: hasCurrentUserData ? error : null,
    refresh,
    loadMore,
    markRead,
    markAllRead,
    hasMore: hasCurrentUserData && nextCursor !== null,
    unreadCount: hasCurrentUserData ? unreadCount : 0,
    totalCount: hasCurrentUserData ? totalCount : 0,
  };
}
