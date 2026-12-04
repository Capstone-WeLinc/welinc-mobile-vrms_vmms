import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef } from 'react';

import { USER_KEY } from '../../services/mobileAuthRefresh';
import { olderPushesForTicket, pendingTicketFor, vrmsPushData, type PendingTap } from '../logic/push';

// Who was last signed in to Repairs on this phone: the person its pushes are sent to. Kept past
// sign out on purpose, so a tap made while signed out can be matched to the next sign in.
const LAST_VRMS_USER_KEY = 'vrms_push_last_user';

async function signedInUserId(): Promise<string | null> {
  try {
    const stored = await SecureStore.getItemAsync(USER_KEY);
    const id = stored ? (JSON.parse(stored) as { id?: unknown }).id : null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

type Handlers = {
  /** Opens the Repairs tab on this ticket. */
  onOpenTicket: (ticketId: string) => void;
  /** A VRMS push came in while the app is open: refresh what shows VRMS data. */
  onVrmsPush: () => void;
};

// VRMS spec 0035, AC-21: a tap on a VRMS push opens its ticket, also when the tap started the app
// or came in while signed out (it waits for the sign in, and opens only if the same person signs
// in: build 5, B3). A push that arrives while the app is open refreshes the lists and clears older
// pushes of the same ticket from the shade.
export function usePushRouting(signedInToVrms: boolean, handlers: Handlers): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  // The owner is read from storage, so the tap waits as a promise the sign in can await
  const pending = useRef<Promise<PendingTap> | null>(null);
  const ready = useRef(signedInToVrms);
  useEffect(() => {
    ready.current = signedInToVrms;
    if (!signedInToVrms) return;
    let active = true;
    void (async () => {
      const tap = pending.current;
      pending.current = null;
      // The tap's owner is read before this sign in overwrites who was last signed in
      const [userId, waiting] = await Promise.all([signedInUserId(), tap]);
      if (userId) await SecureStore.setItemAsync(LAST_VRMS_USER_KEY, userId).catch(() => undefined);
      const ticketId = pendingTicketFor(waiting ?? null, userId);
      if (active && ticketId) latest.current.onOpenTicket(ticketId);
    })();
    return () => {
      active = false;
    };
  }, [signedInToVrms]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      const data = vrmsPushData(response?.notification.request.content.data);
      if (!data?.ticketId) return;
      Notifications.clearLastNotificationResponse();
      if (ready.current) {
        latest.current.onOpenTicket(data.ticketId);
        return;
      }
      const ticketId = data.ticketId;
      pending.current = SecureStore.getItemAsync(LAST_VRMS_USER_KEY)
        .catch(() => null)
        .then((ownerId) => ({ ticketId, ownerId }));
    };
    // A tap that started the app (unreadable where the native module is missing, as in Jest)
    try {
      open(Notifications.getLastNotificationResponse());
    } catch {
      // No tap to follow
    }
    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const received = Notifications.addNotificationReceivedListener((notification) => {
      const data = vrmsPushData(notification.request.content.data);
      if (!data) return;
      if (ready.current) latest.current.onVrmsPush();
      void Notifications.getPresentedNotificationsAsync()
        .then((shown) =>
          olderPushesForTicket(
            shown.map((n) => ({ id: n.request.identifier, data: n.request.content.data })),
            data.ticketId,
            notification.request.identifier,
          ),
        )
        .then((ids) => Promise.all(ids.map((id) => Notifications.dismissNotificationAsync(id))))
        .catch(() => undefined);
    });
    return () => {
      tapped.remove();
      received.remove();
    };
  }, []);
}
