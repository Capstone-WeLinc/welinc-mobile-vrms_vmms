import { formatCalendarDay } from './format';

// Spec 0029 (child 0003), AC-16: the truck's upcoming trips from BMS (GET
// /vrms/repairs/vehicle-schedule), read live, never cached. As the web's lib/expedite.ts and
// lib/tripsList.ts. Tells whoever works the ticket when the truck is needed next.

export type UpcomingTrip = {
  bookingNumber: string;
  jobOrderNumber: string | null;
  /** YYYY-MM-DD, Asia/Manila. */
  serviceDate: string;
  /** HH:MM, or null when BMS has no dispatch time yet. */
  dispatchTime: string | null;
  status: string;
};

/** `available: false` means BMS can't be reached; nothing else is wrong. */
export type UpcomingTrips = { available: true; items: UpcomingTrip[] } | { available: false };

export const TRIPS_SHOWN = 5;
export const BMS_UNREACHABLE = 'BMS can’t be reached.';
export const NO_TRIPS = 'No trips booked in the next 14 days.';

const OPEN = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'FOR_VERIFICATION', 'OUTSOURCED', 'PENDING_APPROVAL'];

/** The web reads trips for an open ticket's truck only. */
export function tripsVehicleId(ticket: { status: string; vehicleId?: string }): string | null {
  return OPEN.includes(ticket.status) && ticket.vehicleId ? ticket.vehicleId : null;
}

/** "Dec 14" plus " 06:30" when BMS has a dispatch time. Calendar values, so no zone shift. */
export function tripWhen(trip: Pick<UpcomingTrip, 'serviceDate' | 'dispatchTime'>): string {
  const day = formatCalendarDay(trip.serviceDate) ?? trip.serviceDate;
  if (!trip.dispatchTime) return day;
  const [h = '0', min = '0'] = trip.dispatchTime.split(':');
  return `${day} ${h.padStart(2, '0')}:${min.padStart(2, '0')}`;
}

/** BMS's dispatch status in words; anything new shows as BMS wrote it, in sentence case. */
export function tripStatusLabel(status: string): string {
  if (status === 'CONFIRMED') return 'Confirmed';
  if (status === 'PENDING') return 'Pending';
  return status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ');
}

/** "JO-1, BK-9" or the booking alone. */
export function tripCode(trip: Pick<UpcomingTrip, 'jobOrderNumber' | 'bookingNumber'>): string {
  return trip.jobOrderNumber ? `${trip.jobOrderNumber}, ${trip.bookingNumber}` : trip.bookingNumber;
}

export function visibleTrips(items: UpcomingTrip[], limit = TRIPS_SHOWN) {
  return { shown: items.slice(0, limit), more: Math.max(0, items.length - limit) };
}

/** A trip that leaves before the ticket's due time, read at Manila's +08:00. */
export function leavesBeforeDue(trip: Pick<UpcomingTrip, 'serviceDate' | 'dispatchTime'>, dueAt: string | null | undefined): boolean {
  if (!dueAt) return false;
  // BMS may send "6:30": pad it, or the moment would be Invalid Date
  const [h = '0', min = '0'] = (trip.dispatchTime ?? '00:00').split(':');
  const leaves = new Date(`${trip.serviceDate}T${h.padStart(2, '0')}:${min.padStart(2, '0')}:00+08:00`).getTime();
  return Number.isFinite(leaves) && leaves < new Date(dueAt).getTime();
}

/** The card's one line: "Next trip Dec 14 06:30, before it's due", or what BMS said. */
export function tripsSummary(trips: UpcomingTrips | null, dueAt: string | null | undefined): { text: string; warn: boolean } | null {
  if (!trips) return null;
  if (!trips.available) return { text: BMS_UNREACHABLE, warn: false };
  const next = trips.items[0];
  if (!next) return { text: NO_TRIPS, warn: false };
  const before = leavesBeforeDue(next, dueAt);
  return { text: `Next trip ${tripWhen(next)}${before ? ', before it’s due' : ''}`, warn: before };
}
