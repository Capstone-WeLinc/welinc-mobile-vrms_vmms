import { useEffect, useMemo, useState } from "react";

import { fetchSentBackIds } from "../vrms/api/endpoints";
import { useTicketList } from "../vrms/hooks/useTicketList";
import type { TicketView } from "../vrms/types";
import type { VrmsTodayItem, VrmsTodaySource } from "./todayList";

// STAND-IN until repairs ships useVrmsToday (VRMS spec 0035 child 0002, task 10, option A): the
// Repairs part of Today from the cached "mine" list. Late and due today by the due date, then In
// progress and On hold. The chief summary stays empty until the real hook brings the counts.
// Delete it when vrms/screens exports the real hook.

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function todayItems(tickets: TicketView[], sentBack: ReadonlySet<string>, now: Date): VrmsTodayItem[] {
  const items: VrmsTodayItem[] = [];
  for (const ticket of tickets) {
    const open = ticket.status === "ASSIGNED" || ticket.status === "IN_PROGRESS" || ticket.status === "ON_HOLD";
    if (!open) continue;
    const due = ticket.dueAt ? new Date(ticket.dueAt) : null;
    const state: VrmsTodayItem["state"] | null =
      due && due.getTime() < now.getTime()
        ? "late"
        : due && sameDay(due, now)
          ? "dueToday"
          : ticket.status === "ASSIGNED"
            ? null
            : "inProgress";
    if (!state) continue;
    items.push({
      ticketId: ticket.id,
      plate: ticket.vehiclePlate,
      issue: ticket.issueDescription,
      state,
      sentBack: sentBack.has(ticket.id),
      dueAt: ticket.dueAt,
    });
  }
  return items;
}

/** Call only inside the VRMS session (a person with VRMS). */
export function useVrmsTodayStub(userId: string): VrmsTodaySource {
  const mine = useTicketList(userId, "mine");
  const [sentBack, setSentBack] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let active = true;
    fetchSentBackIds()
      .then((ids) => active && setSentBack(new Set(ids)))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const items = useMemo(() => todayItems(mine.tickets, sentBack, new Date()), [mine.tickets, sentBack]);
  const { refresh } = mine;
  return {
    items,
    chief: null,
    error: mine.error && !mine.tickets.length ? mine.error : null,
    retry: () => void refresh(true),
  };
}
