import { SyncService } from "../services/SyncService";

const mockGet = jest.fn();
const mockReconcile = jest.fn().mockResolvedValue(undefined);
const mockKnown = jest.fn();

jest.mock("axios", () => ({
  ...jest.requireActual("axios"),
  create: () => ({ get: mockGet, interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } } }),
}));
jest.mock("../services/mobileAuthRefresh", () => ({ installMobileAuthRefresh: jest.fn() }));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }), addEventListener: jest.fn() },
}));
jest.mock("../database/database", () => ({ initializeDatabase: async () => ({ getAllAsync: mockKnown }) }));
jest.mock("../database/writeTransaction", () => ({ withWriteTransaction: (task: (db: unknown) => Promise<void>) => task({}) }));
jest.mock("../repositories/MaintenanceRepository", () => ({ MaintenanceRepository: jest.fn(() => ({ reconcileSnapshot: mockReconcile })) }));

const schedule = { id: "s1", vehicleId: "v1", title: "Oil change", status: "PENDING", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockResolvedValue({ data: [schedule] });
});

test("an open list asks for the work orders alone (B10)", async () => {
  mockKnown.mockResolvedValue([{ id: "v1" }]);
  await new SyncService({ apiBaseUrl: "http://localhost:3000" }).syncWorkOrders();
  expect(mockGet.mock.calls).toEqual([["/maintenance-schedules"]]);
  expect(mockReconcile).toHaveBeenCalledTimes(1);
});

test("a work order on a vehicle this phone has never seen runs the full sync", async () => {
  mockKnown.mockResolvedValue([]);
  const service = new SyncService({ apiBaseUrl: "http://localhost:3000" });
  const full = jest.spyOn(service, "sync").mockResolvedValue({} as never);
  await service.syncWorkOrders();
  expect(full).toHaveBeenCalledTimes(1);
  expect(mockReconcile).not.toHaveBeenCalled();
});
