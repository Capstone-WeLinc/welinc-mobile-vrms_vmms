import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { SearchScreen } from "../screens/SearchScreen";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../database/database", () => ({
  getMaintenanceSchedules: jest.fn(async () => [
    { id: "s1", workOrderNumber: "WO-001", vehicleId: "v1", title: "Oil change", status: "DUE", priority: "HIGH", assignedMechanic: null, assignedMechanicId: "m1", chiefMechanicId: "c1", deletedAt: null },
    { id: "s2", workOrderNumber: "WO-002", vehicleId: "v1", title: "Brakes", status: "DUE", priority: "HIGH", assignedMechanic: null, assignedMechanicId: "m1", chiefMechanicId: "c2", deletedAt: null },
  ]),
  getVehicles: jest.fn(async () => []),
}));
jest.mock("../screens/workOrderModel", () => ({
  loadWorkOrdersFromCache: jest.fn(async () => [
    { id: "s1", chiefMechanicId: "c1", chiefMechanic: "Chief One" },
    // Not started yet, so it has no name of its own
    { id: "s2", chiefMechanicId: "c2", chiefMechanic: "" },
    { id: "s3", chiefMechanicId: "c2", chiefMechanic: "Chief Two" },
  ]),
}));
jest.mock("../screens/WorkOrderScreen", () => {
  const React = jest.requireActual("react");
  const { Text } = jest.requireActual("react-native");
  return { WorkOrderRow: ({ order, onPress }: { order: { id: string }; onPress: () => void }) => React.createElement(Text, { onPress }, order.id) };
});
jest.mock("../services/useSearchHistory", () => ({
  useSearchHistory: () => ({ items: ["brakes"], loading: false, error: null, recordSearch: jest.fn(async () => true), clearHistory: jest.fn() }),
}));

test("finds a work order by its chief's name and opens it; recent searches show only while the field is empty", async () => {
  const onOpenWorkOrder = jest.fn();
  const onClose = jest.fn();
  const user = { id: "m1", name: "Mechanic One", email: "m1@welinc.com", roles: [] } as unknown as Parameters<typeof SearchScreen>[0]["user"];
  const view = await render(
    <SearchScreen user={user} accessRole="mechanic" notifications={[]} onOpenWorkOrder={onOpenWorkOrder} onOpenNotification={jest.fn()} onClose={onClose} />,
  );
  expect(view.getByText("Recent searches")).toBeTruthy();

  await fireEvent.changeText(view.getByLabelText("Search work orders and notifications"), "chief two");
  await fireEvent.press(await view.findByText("s2"));
  expect(view.queryByText("s1")).toBeNull();
  expect(view.queryByText("Recent searches")).toBeNull();
  await waitFor(() => expect(onOpenWorkOrder).toHaveBeenCalledWith("s2"));
  expect(onClose).toHaveBeenCalled();
});
