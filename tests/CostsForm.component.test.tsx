// Costs form: Save sends the version the fields were filled from, not the newest copy of the ticket.
import type { ComponentProps } from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { updateCosts } from "../vrms/api/decisions";
import { CostsFormScreen } from "../vrms/screens/CostsForm";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("@react-navigation/native", () => {
  const { useEffect } = jest.requireActual("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]), useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn(), goBack: jest.fn() }) };
});
jest.mock("../vrms/ui/Sheet", () => ({ Sheet: () => null }));
jest.mock("../vrms/session", () => ({ useVrmsSession: () => ({ userId: "u1", offline: false }) }));
jest.mock("../vrms/repositories/ticketCache", () => ({ saveDetail: jest.fn(async () => undefined) }));
jest.mock("../vrms/api/decisions", () => ({
  updateCosts: jest.fn(),
  failureParts: (caught: { status?: number }) => ({ status: caught.status ?? null, message: null }),
}));

const mockState = { ticket: null as unknown, reload: jest.fn(async () => undefined) };
jest.mock("../vrms/hooks/useTicket", () => ({ useTicket: () => ({ ticket: mockState.ticket, error: null, reload: mockState.reload }) }));

const ticketAt = (updatedAt: string, partsCost: number, laborCost: number) => ({
  id: "t1",
  status: "IN_PROGRESS",
  vehiclePlate: "ABC 1234",
  can: { editCosts: true },
  isLumpSum: true,
  repairParts: [],
  partsCost,
  laborCost,
  updatedAt,
});
const props = { navigation: { goBack: jest.fn() }, route: { params: { ticketId: "t1" } } } as unknown as ComponentProps<typeof CostsFormScreen>;

beforeEach(() => {
  jest.clearAllMocks();
  (updateCosts as jest.Mock).mockResolvedValue(ticketAt("v3", 100, 200));
});

test("Save sends the version the fields were filled from, so a change made on the web answers 409", async () => {
  mockState.ticket = ticketAt("v1", 100, 200);
  const view = await render(<CostsFormScreen {...props} />);
  // The newest copy arrives while the form is open; the fields stay as they were filled
  mockState.ticket = ticketAt("v2", 5000, 900);
  await view.rerender(<CostsFormScreen {...props} />);
  await fireEvent.press(view.getByText("Save"));
  await waitFor(() => expect(updateCosts).toHaveBeenCalledTimes(1));
  expect((updateCosts as jest.Mock).mock.calls[0][1]).toMatchObject({ partsCost: 100, laborCost: 200, lastUpdatedAt: "v1" });
});

test("after a 409 the next Save sends the reloaded version", async () => {
  mockState.ticket = ticketAt("v1", 100, 200);
  const view = await render(<CostsFormScreen {...props} />);
  mockState.ticket = ticketAt("v2", 5000, 900);
  await view.rerender(<CostsFormScreen {...props} />);
  (updateCosts as jest.Mock).mockRejectedValueOnce({ status: 409 });
  await fireEvent.press(view.getByText("Save"));
  await waitFor(() => expect(view.getByText(/Costs changed since you opened this/)).toBeTruthy());
  await fireEvent.press(view.getByText("Save"));
  await waitFor(() => expect(updateCosts).toHaveBeenCalledTimes(2));
  expect((updateCosts as jest.Mock).mock.calls[1][1]).toMatchObject({ lastUpdatedAt: "v2" });
});
