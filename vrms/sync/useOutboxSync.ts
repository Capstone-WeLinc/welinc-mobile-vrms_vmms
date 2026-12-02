import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { clearOutbox, nextTryTime, resetSending, retryAllNow, waitingCount } from '../repositories/outbox';
import { onOutboxChange, syncNow } from './engine';

// VRMS spec 0035 child 0001, AC-4, AC-9 and AC-11: the phone sends the queue on its own. When
// the network comes back (the retry steps start over), when the app comes to the foreground,
// every 60 seconds while something waits, and when the earliest retry time comes. Only one
// send runs at a time (the engine). Each send goes through the VRMS client, which refreshes the
// token first when it has to.

const EVERY_MS = 60_000;
/** A retry time further away than this is left to the 60 second tick. */
const LONGEST_TIMER_MS = EVERY_MS;

export function useOutboxSync(userId: string | undefined, enabled: boolean): void {
  useEffect(() => {
    if (!userId || !enabled) return;
    let active = true;
    let online = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      if (!active || !online) return;
      await syncNow(userId).catch(() => undefined);
      if (!active) return;
      // AC-9: wake up for the earliest retry instead of waiting for the next tick
      const at = await nextTryTime(userId).catch(() => null);
      if (timer) clearTimeout(timer);
      timer = null;
      if (at) {
        const wait = Math.max(Date.parse(at) - Date.now(), 1_000);
        if (wait <= LONGEST_TIMER_MS) timer = setTimeout(() => void run(), wait);
      }
    };

    void (async () => {
      // AC-11: another person's rows and files go before anything else; rows the app left
      // half sent wait again (every kind is safe to send twice)
      await clearOutbox(userId).catch(() => undefined);
      await resetSending().catch(() => undefined);
      void run();
    })();

    const net = NetInfo.addEventListener((state) => {
      const back = state.isConnected === true && !online;
      online = state.isConnected !== false;
      if (back) void retryAllNow(userId).then(run).catch(() => undefined);
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    const tick = setInterval(() => {
      void waitingCount(userId)
        .then((n) => (n > 0 ? run() : undefined))
        .catch(() => undefined);
    }, EVERY_MS);
    // A change queued while online is sent by the screen that queued it; this only keeps the
    // retry timer in step with the queue
    const stop = onOutboxChange(() => {
      if (!timer) void nextTryTime(userId).then((at) => (at && Date.parse(at) <= Date.now() ? run() : undefined));
    });

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      net();
      app.remove();
      clearInterval(tick);
      stop();
    };
  }, [enabled, userId]);
}
