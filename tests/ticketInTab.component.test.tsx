import { NavigationContainer, createNavigationContainerRef, useIsFocused } from "@react-navigation/native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { BackHandler, Pressable, Text, View } from "react-native";

import { RootTabs, ShellRenderProvider, type ShellRender } from "../navigation/RootTabs";
import { ShellTabBar } from "../navigation/ShellTabBar";
import { ticketInTab } from "../navigation/ticketInTab";
import type { RootTabParams } from "../navigation/types";
import type { ScreenKey } from "../vrms/logic/audiences";

// The app's real tabs and stacks, with stand-ins for the Repairs screens: a ticket opened in a tab
// must leave that tab's list under it, whether or not the tab was opened before.

jest.setTimeout(60000);

type StubProps = { navigation: { goBack: () => void }; route: { params?: { ticketId: string; from?: string } } };

jest.mock("../vrms/screens", () => ({
  ...jest.requireActual("../vrms/navigation"),
  repairsScreens: {
    MyTickets: () => <MockShown text="Repairs list" />,
    Ticket: ({ navigation, route }: StubProps) => (
      <>
        <MockShown text={`Ticket ${route.params?.ticketId}`} />
        <MockBack label={`Back to ${route.params?.from}`} onPress={navigation.goBack} />
      </>
    ),
  },
}));
jest.mock("../screens/WorkOrderDetailScreen", () => ({ WorkOrderDetailScreen: () => null }));

/** Only the screen in front draws its text. */
function MockShown({ text }: { text: string }) {
  return useIsFocused() ? <Text>{text}</Text> : null;
}
function MockBack({ label, onPress }: { label: string; onPress: () => void }) {
  return useIsFocused() ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} /> : null;
}

const TABS: ScreenKey[] = ["dashboard", "work-orders", "repairs", "notifications", "profile"];
const shell = { screen: (key: string) => <MockShown text={`${key} home`} /> } as unknown as ShellRender;

let backHandlers: (() => boolean | null | undefined)[] = [];
beforeEach(() => {
  backHandlers = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    backHandlers.push(handler as () => boolean);
    return { remove: () => void (backHandlers = backHandlers.filter((item) => item !== handler)) };
  });
});
afterEach(() => jest.restoreAllMocks());

/** Android's back button: the newest listener first; false means the app would close. */
const hardwareBack = async () => {
  let handled = false;
  await act(async () => {
    handled = [...backHandlers].reverse().some((handler) => handler());
  });
  return handled;
};

async function openApp(onReady?: (ref: ReturnType<typeof createNavigationContainerRef<RootTabParams>>) => void) {
  const ref = createNavigationContainerRef<RootTabParams>();
  await render(
    <ShellRenderProvider value={shell}>
      <NavigationContainer ref={ref} onReady={() => onReady?.(ref)}>
        <RootTabs
          tabs={TABS}
          home="dashboard"
          tabBar={({ state }) => {
            const nested = state.routes[state.index].state;
            return (
              <View>
                <ShellTabBar
                  tabs={TABS}
                  current={state.routes[state.index].name as ScreenKey}
                  inboxBadge={0}
                  hidden={nested?.routes[nested.index ?? 0]?.name === "Ticket"}
                  onPress={(key) => ref.navigate(key)}
                />
              </View>
            );
          }}
        />
      </NavigationContainer>
    </ShellRenderProvider>,
  );
  return ref;
}
type Ref = Awaited<ReturnType<typeof openApp>>;

const openTicket = (ref: Ref, id: string) => act(async () => ref.navigate("repairs", ticketInTab(id, "Repairs")));
const tapTab = (name: string) => fireEvent.press(screen.getByRole("tab", { name }));
const tapBack = (label: string) => fireEvent.press(screen.getByRole("button", { name: `Back to ${label}` }));

test("Repairs never opened: back from the ticket shows the Repairs list, and so does its tab", async () => {
  const ref = await openApp();
  expect(screen.getByText("dashboard home")).toBeTruthy();

  await openTicket(ref, "A");
  expect(screen.getByText("Ticket A")).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Repairs" })).toBeNull();

  await tapBack("Repairs");
  expect(screen.getByText("Repairs list")).toBeTruthy();

  await tapTab("Dashboard");
  expect(screen.getByText("dashboard home")).toBeTruthy();
  await tapTab("Repairs");
  expect(screen.getByText("Repairs list")).toBeTruthy();
});

test("Android back goes ticket, Repairs list, Dashboard, then closes the app", async () => {
  const ref = await openApp();
  await openTicket(ref, "A");

  expect(await hardwareBack()).toBe(true);
  expect(screen.getByText("Repairs list")).toBeTruthy();
  expect(await hardwareBack()).toBe(true);
  expect(screen.getByText("dashboard home")).toBeTruthy();
  expect(await hardwareBack()).toBe(false);
});

test("Repairs already open: one ticket on the list, and a second visit opens the new one", async () => {
  const ref = await openApp();
  await tapTab("Repairs");
  await tapTab("Dashboard");

  await openTicket(ref, "A");
  await tapBack("Repairs");
  expect(screen.getByText("Repairs list")).toBeTruthy();

  await tapTab("Dashboard");
  await openTicket(ref, "B");
  expect(screen.getByText("Ticket B")).toBeTruthy();
  await hardwareBack();
  expect(screen.getByText("Repairs list")).toBeTruthy();
});

test("a push that starts the app opens its ticket with the Repairs list under it", async () => {
  await openApp((ref) => ref.navigate("repairs", ticketInTab("P", "Repairs")));
  expect(screen.getByText("Ticket P")).toBeTruthy();
  await hardwareBack();
  expect(screen.getByText("Repairs list")).toBeTruthy();
});

test.each([
  ["notifications", "Inbox", "notifications home"],
  ["dashboard", "Dashboard", "dashboard home"],
] as const)("a ticket opened in %s goes back to %s", async (tab, from, home) => {
  const ref = await openApp();
  await act(async () => ref.navigate(tab, ticketInTab("C", from)));
  expect(screen.getByText("Ticket C")).toBeTruthy();
  await tapBack(from);
  expect(screen.getByText(home)).toBeTruthy();
});
