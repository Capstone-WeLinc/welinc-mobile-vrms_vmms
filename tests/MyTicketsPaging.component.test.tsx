// Repairs lists are paged 20 at a time: scrolling to the end of To do, Waiting, My work and To check
// asks for the next page (it used to for Finished and Checked by you only).
import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { MyTicketsScreen } from "../vrms/screens/MyTicketsScreen";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("@react-navigation/native", () => {
  const { useEffect } = jest.requireActual("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]), useNavigation: () => ({}) };
});
jest.mock("../vrms/ui/Sheet", () => ({ Sheet: () => null }));

const mockPaging = {
  tabs: ["toDo", "waiting", "done"] as string[],
  mineMore: jest.fn(),
  doneMore: jest.fn(),
  checkedMore: jest.fn(),
  toCheckMore: jest.fn(),
};
const list = (loadMore: jest.Mock) => ({ tickets: [], total: 0, fetchedAt: null, loading: false, refreshing: false, loadingMore: false, offline: false, error: null, refresh: jest.fn(), loadMore });
jest.mock("../vrms/hooks/useRepairsHome", () => ({
  useRepairsHome: () => ({
    mine: list(mockPaging.mineMore),
    done: list(mockPaging.doneMore),
    sections: { sentBack: [], inProgress: [], toStart: [] },
    waiting: [],
    details: new Map(),
    permissions: null,
    tabs: mockPaging.tabs,
    refreshAll: jest.fn(),
  }),
}));
jest.mock("../vrms/hooks/useCheckedByYou", () => ({ useCheckedByYou: () => ({ rows: [], loadMore: mockPaging.checkedMore, loadingMore: false }) }));
jest.mock("../vrms/hooks/useTeam", () => ({ useTeam: () => ({ refresh: jest.fn() }) }));
jest.mock("../vrms/hooks/useGaragePick", () => ({ useGaragePick: () => ({ choices: null, garageId: null, garage: null, pick: jest.fn() }) }));
jest.mock("../vrms/hooks/useQueueCounts", () => ({ useQueueCounts: () => ({ waiting: 0, notApplied: 0, firstNotAppliedTicket: null }) }));
jest.mock("../vrms/session", () => ({ useVrmsSession: () => ({ userId: "u1", refreshSignal: 0, offline: false, permissions: null }) }));
jest.mock("../vrms/sync/clockStore", () => ({ refreshClockFromServer: jest.fn(), useClock: () => ({ todaySeconds: 0 }) }));
jest.mock("../vrms/screens/ToCheckView", () => {
  const { useEffect } = jest.requireActual("react");
  const { Text } = jest.requireActual("react-native");
  return {
    ToCheckView: ({ loadMoreRef }: { loadMoreRef: { current: (() => void) | null } }) => {
      useEffect(() => {
        loadMoreRef.current = mockPaging.toCheckMore;
      }, [loadMoreRef]);
      return <Text>verify rows</Text>;
    },
  };
});
jest.mock("../vrms/screens/TeamView", () => ({ TeamView: () => null }));

// "scroll" does not bubble in React Native: fire it on the scroll view itself, found from a row inside it
function scrollViewAbove(text: string) {
  let node = screen.getByText(text) as { type: unknown; parent: unknown };
  while (node.type !== "RCTScrollView") node = node.parent as typeof node;
  return node as never;
}

const props = { navigation: { navigate: jest.fn() } } as unknown as ComponentProps<typeof MyTicketsScreen>;
const nearEnd = { nativeEvent: { layoutMeasurement: { height: 800 }, contentOffset: { y: 900 }, contentSize: { height: 1000 } } };
const farFromEnd = { nativeEvent: { layoutMeasurement: { height: 800 }, contentOffset: { y: 0 }, contentSize: { height: 5000 } } };

beforeEach(() => jest.clearAllMocks());

test("a mechanic's To do asks for the next page near the end, and only there", async () => {
  mockPaging.tabs = ["toDo", "waiting", "done"];
  await render(<MyTicketsScreen {...props} />);
  await fireEvent.scroll(scrollViewAbove("Nothing assigned to you"), farFromEnd);
  expect(mockPaging.mineMore).not.toHaveBeenCalled();
  await fireEvent.scroll(scrollViewAbove("Nothing assigned to you"), nearEnd);
  expect(mockPaging.mineMore).toHaveBeenCalledTimes(1);
  expect(mockPaging.doneMore).not.toHaveBeenCalled();
});

test("a chief's To check asks for the next page of the verify list", async () => {
  mockPaging.tabs = ["toCheck", "myWork", "team"];
  await render(<MyTicketsScreen {...props} />);
  await fireEvent.scroll(scrollViewAbove("verify rows"), nearEnd);
  expect(mockPaging.toCheckMore).toHaveBeenCalledTimes(1);
  expect(mockPaging.mineMore).not.toHaveBeenCalled();
});
