import { canOpenFromNotification, notOpenableMessage } from "../screens/workOrderAccess";

jest.mock("../database/database", () => ({ getDatabase: jest.fn() }));

const orders = [
  { id: "wo-own", assignedMechanicId: "mech-1", chiefMechanicId: "chief-1" },
  { id: "wo-other-chief", assignedMechanicId: "mech-2", chiefMechanicId: "chief-2" },
];

test("a chief opens a notification's work order only when they are its chief", async () => {
  const load = jest.fn(async () => orders);
  expect(await canOpenFromNotification("wo-own", "chiefMechanic", "chief-1", undefined, load)).toBe(true);
  expect(await canOpenFromNotification("wo-other-chief", "chiefMechanic", "chief-1", undefined, load)).toBe(false);
});

test("a work order not saved yet syncs once, then opens when it arrived", async () => {
  let saved = orders.slice(0, 1);
  const load = jest.fn(async () => saved);
  const sync = jest.fn(async () => {
    saved = [...orders, { id: "wo-new", assignedMechanicId: "mech-1", chiefMechanicId: "chief-1" }];
  });
  expect(await canOpenFromNotification("wo-new", "mechanic", "mech-1", sync, load)).toBe(true);
  expect(sync).toHaveBeenCalledTimes(1);
});

test("a failed sync falls back to what is saved, and an open work order never syncs", async () => {
  const load = jest.fn(async () => orders);
  const sync = jest.fn(async () => {
    throw new Error("offline");
  });
  expect(await canOpenFromNotification("wo-missing", "mechanic", "mech-1", sync, load)).toBe(false);
  expect(await canOpenFromNotification("wo-own", "mechanic", "mech-1", sync, load)).toBe(true);
  expect(sync).toHaveBeenCalledTimes(1);
});

test("the message says why in the person's own role", () => {
  expect(notOpenableMessage("chiefMechanic").description).toMatch(/Another chief mechanic/);
  expect(notOpenableMessage("mechanic").description).toMatch(/isn't assigned to you/);
});
