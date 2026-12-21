// Audit F8 (round 2): the server's answer is used only for the word it was asked for.
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import React from "react";

import { SearchScreen } from "../screens/SearchScreen";

const mockGet = jest.fn();

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock("../api/client", () => ({ isOfflineError: () => false, vrmsApi: { get: (...args: unknown[]) => mockGet(...args) } }));
jest.mock("../session", () => ({ useVrmsSession: () => ({ userId: "u1", offline: false, permissions: { keys: [], version: 1, modules: {}, inRoster: true } }) }));
jest.mock("../repositories/ticketCache", () => ({ readCachedTickets: jest.fn(async () => []) }));

const ticket = (id: string, plate: string) => ({ id, vehiclePlate: plate, repairNumber: `REP-${id}`, issueDescription: "x", status: "CLOSED", closedAt: "2026-12-01T00:00:00Z", mechanics: [] });

test("old results go when the word changes, and No matches waits for the answer", async () => {
  mockGet.mockResolvedValueOnce({ data: { data: [ticket("1", "ABC 111")] } });
  const view = await render(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() } as never} route={{} as never} />);
  const field = view.getByLabelText("Search your repairs");

  await fireEvent.changeText(field, "abc");
  expect(view.getByText("Searching…")).toBeTruthy();
  expect(view.queryByText("No matches")).toBeNull();
  expect(await view.findByText("Done")).toBeTruthy();

  // A new word, and its request is still out (it never answers): the old Done list is gone
  mockGet.mockReturnValueOnce(new Promise(() => undefined));
  await fireEvent.changeText(field, "xyz");
  expect(view.queryByText("Done")).toBeNull();
  expect(view.getByText("Searching…")).toBeTruthy();
  expect(view.queryByText("No matches")).toBeNull();
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));

  // A failed request ends the wait
  mockGet.mockRejectedValueOnce(new Error("boom"));
  await fireEvent.changeText(field, "xyzz");
  expect(await view.findByText("No matches")).toBeTruthy();
});
