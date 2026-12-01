import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';

import { olderPushesForTicket, vrmsPushData } from '../logic/push';

type Handlers = {
  /** Opens the Repairs tab on this ticket. */
  onOpenTicket: (ticketId: string) => void;
  /** A VRMS push came in while the app is open: refresh what shows VRMS data. */
  onVrmsPush: () => void;
};

// VRMS spec 0035, AC-21: a tap on a VRMS push opens its ticket, also when the tap started the app
// or came in while signed out (it waits for the sign in). A push that arrives while the app is
// open refreshes the lists and clears older pushes of the same ticket from the shade.
export function usePushRouting(signedInToVrms: boolean, handlers: Handlers): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const pending = useRef<string | null>(null);
  const ready = useRef(signedInToVrms);
  useEffect(() => {
    ready.current = signedInToVrms;
    if (signedInToVrms && pending.current) {
      latest.current.onOpenTicket(pending.current);
      pending.current = null;
    }
  }, [signedInToVrms]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      const data = vrmsPushData(response?.notification.request.content.data);
      if (!data?.ticketId) return;
      Notifications.clearLastNotificationResponse();
      if (ready.current) latest.current.onOpenTicket(data.ticketId);
      else pending.current = data.ticketId;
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
