// Audit F4 + F8: unlocked badge and banner show for everyone whenever isUnlocked is true (not gated
// on costs), and CostsForm shows the web-aligned save-and-lock warning.
import { render } from "@testing-library/react-native";
import React from "react";

import { COSTS_LOCK_HINT, UNLOCKED_BANNER } from "../logic/costs";
import type { TicketDetail } from "../types";

let mockTicket: TicketDetail | null = null;
let mockKeys: string[] = [];

jest.mock("@react-navigation/native", () => ({
  useFocusEffect: jest.fn(),
  useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn(), goBack: jest.fn() }),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock("../session", () => ({
  useVrmsSession: () => ({
    userId: "u1",
    userEmail: "mech@example.com",
    offline: false,
    permissions: { keys: mockKeys, version: 1, modules: {}, inRoster: true },
  }),
}));

jest.mock("../hooks/useTicket", () => ({
  useTicket: () => ({
    ticket: mockTicket,
    error: null,
    otherGarage: null,
    waiting: [],
    refused: [],
    waitingMoveTo: null,
    moving: false,
    reload: jest.fn(),
    move: jest.fn(),
    toggleStep: jest.fn(),
    retry: jest.fn(),
    dismiss: jest.fn(),
  }),
}));

jest.mock("../hooks/useTicketPhotos", () => ({
  useTicketPhotos: () => ({
    before: [],
    after: [],
    canAdd: false,
    capture: { visible: false, onDone: jest.fn(), onClose: jest.fn() },
    add: jest.fn(),
  }),
}));

jest.mock("../hooks/useWorkingOn", () => ({ markLastWorked: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../events", () => ({ ticketOpened: jest.fn() }));
jest.mock("../sync/clockStore", () => ({
  forgottenClockSnoozedUntil: () => 0,
  snoozeForgottenClock: jest.fn(),
  useClock: () => ({ running: null, perTicketSeconds: {} }),
}));
jest.mock("../camera/MultiShotCamera", () => ({ MultiShotCamera: () => null }));
jest.mock("../ui/Sheet", () => ({
  Sheet: (jest.requireActual("react") as typeof React).forwardRef(function MockSheet() {
    return null;
  }),
}));
jest.mock("../../components/ConfirmSheet", () => ({
  ConfirmSheet: (jest.requireActual("react") as typeof React).forwardRef(function MockConfirmSheet() {
    return null;
  }),
}));
jest.mock("../components/ticket/OtherTabs", () => ({
  AddPhotoSheet: () => null,
  HistoryTab: () => null,
  InfoTab: () => null,
  PhotosTab: () => null,
}));
jest.mock("../components/ticket/HoldCard", () => ({ HoldCard: () => null }));
jest.mock("../components/ticket/ReassignSheet", () => ({ ReassignSheet: () => null }));
jest.mock("../components/ticket/TicketCards", () => ({
  NotAppliedCard: () => null,
  OfflineStrip: () => null,
  StepsBanner: () => null,
  TransferCard: () => null,
}));
jest.mock("../components/ticket/WorkTab", () => ({ WorkTab: () => null }));
jest.mock("../components/TransferDecision", () => ({ TicketTransferDecision: () => null }));
jest.mock("../repositories/ticketCache", () => ({ saveDetail: jest.fn() }));
jest.mock("../api/decisions", () => ({ failureParts: jest.fn(), updateCosts: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RepairTicketScreen } = require("../screens/RepairTicketScreen") as typeof import("../screens/RepairTicketScreen");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CostsFormScreen } = require("../screens/CostsForm") as typeof import("../screens/CostsForm");

function makeTicket(extra: Partial<TicketDetail> = {}): TicketDetail {
  return {
    id: "t1",
    repairNumber: "REP-001",
    status: "CLOSED",
    vehiclePlate: "ABC-1234",
    vehicleModel: "Isuzu ELF",
    driverName: "Juan",
    garageLocation: "Main Garage",
    priority: "NORMAL",
    dueAt: null,
    issueDescription: "Brake squeak",
    updatedAt: "2026-12-11T00:00:00.000Z",
    closedAt: "2026-12-11T00:00:00.000Z",
    issues: [],
    mechanics: [],
    moves: [],
    workStartedAt: null,
    can: { work: false, verify: false, editCosts: false, assign: false, editChecklist: false },
    ...extra,
  };
}

const nav = { goBack: jest.fn(), navigate: jest.fn(), addListener: () => () => undefined, dispatch: jest.fn() } as never;

describe("RepairTicketScreen unlocked badge and banner", () => {
  it("shows Unlocked badge and banner to someone who can still change the ticket (a Chief with assign)", async () => {
    mockKeys = ["ticket.view_all", "ticket.assign"];
    mockTicket = makeTicket({ isUnlocked: true, can: { work: false, verify: false, editCosts: false, assign: false, editChecklist: false } });
    const screen = await render(<RepairTicketScreen navigation={nav} route={{ key: "k", name: "Ticket", params: { ticketId: "t1" } }} />);
    expect(screen.getByText("Unlocked")).toBeTruthy();
    expect(screen.getByText(UNLOCKED_BANNER)).toBeTruthy();
  });

  it("hides Unlocked badge and banner from a plain mechanic", async () => {
    mockKeys = ["ticket.work"];
    mockTicket = makeTicket({ isUnlocked: true });
    const screen = await render(<RepairTicketScreen navigation={nav} route={{ key: "k", name: "Ticket", params: { ticketId: "t1" } }} />);
    expect(screen.queryByText("Unlocked")).toBeNull();
    expect(screen.queryByText(UNLOCKED_BANNER)).toBeNull();
  });

  it("hides Unlocked badge and banner when isUnlocked is false or absent", async () => {
    mockKeys = ["ticket.assign"];
    mockTicket = makeTicket({ isUnlocked: false });
    const screen = await render(<RepairTicketScreen navigation={nav} route={{ key: "k", name: "Ticket", params: { ticketId: "t1" } }} />);
    expect(screen.queryByText("Unlocked")).toBeNull();
    expect(screen.queryByText(UNLOCKED_BANNER)).toBeNull();
  });
});

describe("CostsFormScreen unlock copy", () => {
  it("shows the web-aligned lock warning on an unlocked finished ticket", async () => {
    mockTicket = makeTicket({
      status: "CLOSED",
      isUnlocked: true,
      can: { work: false, verify: false, editCosts: true, assign: false, editChecklist: false },
    });
    const screen = await render(<CostsFormScreen navigation={nav} route={{ key: "k", name: "CostsForm", params: { ticketId: "t1" } }} />);
    expect(screen.getByText(COSTS_LOCK_HINT)).toBeTruthy();
    expect(screen.queryByText(/Another unlock is needed to change costs/i)).toBeNull();
  });
});
