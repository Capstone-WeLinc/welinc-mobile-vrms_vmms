import { leavesBeforeDue, tripCode, tripStatusLabel, tripsSummary, tripsVehicleId, tripWhen, visibleTrips, type UpcomingTrip } from "../logic/trips";

const trip = (more: Partial<UpcomingTrip> = {}): UpcomingTrip => ({ bookingNumber: "BK-1", jobOrderNumber: "JO-1", serviceDate: "2026-12-14", dispatchTime: "6:30", status: "CONFIRMED", ...more });

test("trips are read only for an open ticket's truck", () => {
  expect(tripsVehicleId({ status: "IN_PROGRESS", vehicleId: "v1" })).toBe("v1");
  expect(tripsVehicleId({ status: "CLOSED", vehicleId: "v1" })).toBeNull();
  expect(tripsVehicleId({ status: "OPEN" })).toBeNull();
});

test("a trip reads as a calendar day and time, never ISO", () => {
  expect(tripWhen(trip())).toBe("Dec 14 06:30");
  expect(tripWhen(trip({ dispatchTime: null }))).toBe("Dec 14");
  expect(tripCode(trip())).toBe("JO-1, BK-1");
  expect(tripCode(trip({ jobOrderNumber: null }))).toBe("BK-1");
  expect(["CONFIRMED", "PENDING", "IN_TRANSIT"].map(tripStatusLabel)).toEqual(["Confirmed", "Pending", "In transit"]);
});

test("the summary warns when the next trip leaves before the due time (Manila +08:00)", () => {
  const due = "2026-12-14T00:00:00Z"; // 08:00 Manila
  expect(leavesBeforeDue(trip(), due)).toBe(true);
  expect(leavesBeforeDue(trip({ dispatchTime: "09:00" }), due)).toBe(false);
  expect(tripsSummary({ available: true, items: [trip()] }, due)).toEqual({ text: "Next trip Dec 14 06:30, before it’s due", warn: true });
  expect(tripsSummary({ available: true, items: [] }, due)).toEqual({ text: "No trips booked in the next 14 days.", warn: false });
  expect(tripsSummary({ available: false }, due)).toEqual({ text: "BMS can’t be reached.", warn: false });
  expect(tripsSummary(null, due)).toBeNull();
});

test("five trips show, the rest are counted", () => {
  const items = Array.from({ length: 7 }, (_, i) => trip({ bookingNumber: `BK-${i}` }));
  expect(visibleTrips(items).shown).toHaveLength(5);
  expect(visibleTrips(items).more).toBe(2);
});
