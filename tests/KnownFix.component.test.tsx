// VRMS spec 0044 AC-45 to AC-47: the Knowledge base list and one guide on the phone.
import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { queueNotFollowed } from "../vrms/actions";
import { KnownFixesScreen } from "../vrms/screens/KnownFixesScreen";
import { KnownFixScreen } from "../vrms/screens/KnownFixScreen";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("@react-navigation/native", () => {
  const { useEffect } = jest.requireActual("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]), useNavigation: () => ({}) };
});
const mockSession = { userId: "u1", offline: false, permissions: { keys: ["knowledge.view", "knowledge.suggest"], modules: {}, version: 1, inRoster: true } };
jest.mock("../vrms/session", () => ({ useVrmsSession: () => mockSession }));

const mockEntry = {
  id: "k1",
  name: "Brake pads worn",
  status: "ACTIVE",
  version: 3,
  symptoms: "Pedal sinks",
  safetyNotes: "Chock the wheels",
  estimatedHours: null,
  steps: [{ position: 1, text: "Lift the truck" }],
  parts: [{ position: 1, name: "Brake pad", quantity: 4 }],
  stats: { seenCount: 1, typicalHours: null },
  repeatVehicles: [],
  category: { id: "c1", name: "Brakes" },
  component: { id: "m1", name: "Brake pads" },
  appliesTo: { truckModels: [{ label: "Isuzu Elf NKR" }], trucks: [{ vehicleId: "v1", plate: "ABC 1234", model: "", retired: false }] },
  headline: { uses: 23, lastUsedAt: null, label: "" },
  openUnsafe: { flaggedAt: "2026-12-05T02:00:00.000Z", note: "Jack slipped" },
};
const mockTicket = {
  id: "t1",
  status: "IN_PROGRESS",
  vehicleId: "v1",
  vehiclePlate: "ABC 1234",
  can: { work: true },
  issues: [{ id: "i1", steps: [], knowledgeEntry: { id: "k1" } }],
};
jest.mock("../vrms/hooks/useTicket", () => ({ useTicket: () => ({ hasDetail: true, ticket: mockTicket, reload: jest.fn() }) }));
const mockSaved = { value: null as null | { entry: typeof mockEntry; fetchedAt: string } };
jest.mock("../vrms/repositories/ticketCache", () => ({
  readKnowledgeEntry: async () => mockSaved.value,
  readKnowledgeEntries: async () => (mockSaved.value ? [mockSaved.value.entry] : []),
  readMeta: async () => null,
  saveDetail: jest.fn(),
}));
jest.mock("../vrms/repositories/outbox", () => ({ allWaitingRows: async () => [], notAppliedRows: async () => [] }));
jest.mock("../vrms/sync/engine", () => ({ onOutboxChange: () => () => undefined }));
jest.mock("../vrms/actions", () => ({ queueNotFollowed: jest.fn(async () => "r1") }));
const mockRecord = jest.fn(async (_issueId: string, _offers: unknown[]) => undefined);
jest.mock("../vrms/api/endpoints", () => ({
  fetchKnowledgeEntry: async () => mockEntry,
  fetchFixSystems: async () => [{ id: "c1", name: "Brakes" }],
  fetchKnownFixes: async () => [{ id: "k1", name: "Brake pads worn", category: { id: "c1", name: "Brakes" }, component: { id: "m1", name: "Brake pads" }, uses: 23 }],
  recordOffers: (issueId: string, offers: unknown[]) => mockRecord(issueId, offers),
  linkKnownFix: jest.fn(),
}));

// The bottom sheets need their provider; here their content is simply drawn
jest.mock("../vrms/ui/Sheet", () => ({ Sheet: ({ children }: { children: unknown }) => children }));
jest.mock("../components/ConfirmSheet", () => ({ ConfirmSheet: () => null }));

const navigation = { navigate: jest.fn(), goBack: jest.fn(), popTo: jest.fn() };
const props = <T,>(params: T) => ({ navigation, route: { params } }) as unknown as Parameters<typeof KnownFixScreen>[0] & Parameters<typeof KnownFixesScreen>[0];

beforeEach(() => {
  mockSession.offline = false;
  mockSaved.value = null;
});

test("opened from an issue it lists that issue's matches, records them and opens one", async () => {
  const view = await render(<KnownFixesScreen {...props({ ticketId: "t1", issueId: "i1" })} />);
  expect(await view.findByText("Best matches for this issue")).toBeTruthy();
  expect(view.getByText("Used on 23 repairs")).toBeTruthy();
  await waitFor(() => expect(mockRecord).toHaveBeenCalledWith("i1", [{ entryId: "k1", rank: 1, source: "WORD_SEARCH", surface: "PHONE" }]));
  await fireEvent.press(view.getByLabelText("Brake pads worn, Used on 23 repairs"));
  expect(navigation.navigate).toHaveBeenCalledWith("KnownFix", { entryId: "k1", ticketId: "t1", issueId: "i1" });
});

test("offline with nothing saved the list says it needs a connection", async () => {
  mockSession.offline = true;
  const view = await render(<KnownFixesScreen {...props({})} />);
  expect(await view.findByText("Needs a connection")).toBeTruthy();
});

test("shows the guide with its warnings and sends a one tap reason, with no costs or editing", async () => {
  const view = await render(<KnownFixScreen {...props({ entryId: "k1", ticketId: "t1", issueId: "i1" })} />);
  expect(await view.findByText("Brake pads worn")).toBeTruthy();
  expect(view.getByText("v3 · Brakes · Brake pads")).toBeTruthy();
  expect(view.getByText(/Flagged unsafe on Dec 5/)).toBeTruthy();
  expect(view.getByText("Chock the wheels")).toBeTruthy();
  expect(view.getByText("4 × Brake pad")).toBeTruthy();
  expect(view.getByText("Made for this truck")).toBeTruthy();
  expect(view.getByText("Suggest a change")).toBeTruthy();
  // Already linked: no Use this guide
  expect(view.queryByText("Use this guide")).toBeNull();
  expect(view.getByText("Didn’t follow it? Say why")).toBeTruthy();
  await fireEvent.press(view.getByText("Wrong parts"));
  await waitFor(() => expect(queueNotFollowed).toHaveBeenCalledWith("u1", "t1", { entryId: "k1", issueId: "i1", kind: "NOT_FOLLOWED", reason: "WRONG_PARTS" }));
});

test("offline the saved copy shows with its time", async () => {
  mockSession.offline = true;
  mockSaved.value = { entry: mockEntry, fetchedAt: "2026-12-09T01:00:00.000Z" };
  const view = await render(<KnownFixScreen {...props({ entryId: "k1" })} />);
  expect(await view.findByText(/^As of Dec 9/)).toBeTruthy();
  expect(view.getByText("Flag")).toBeTruthy();
});
