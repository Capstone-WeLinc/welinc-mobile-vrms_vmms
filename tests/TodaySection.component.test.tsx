import { fireEvent, render } from "@testing-library/react-native";

import { TodaySection } from "../screens/TodaySection";

const repair = { ticketId: "t1", plate: "TGD 908", issue: "Brakes grinding", state: "late" as const, sentBack: true, dueAt: null };

test("the chief's decisions come first and each row opens its own place", async () => {
  const onOpenTicket = jest.fn();
  const onOpenToCheck = jest.fn();
  const view = await render(
    <TodaySection
      rows={[{ system: "VRMS", key: "VRMS:t1", band: 0, at: null, item: repair }]}
      plates={{}}
      repairs={{ today: { items: [repair], chief: { toCheck: 3, transfers: 1 }, error: null, retry: jest.fn() }, onOpenTicket, onOpenToCheck }}
    />,
  );
  const labels = view.getAllByRole("button").map((row) => row.props.accessibilityLabel);
  expect(labels).toEqual([
    "Repair. 3 jobs. Waiting for your verification. Check",
    "Repair. 1 transfer. Waiting for your decision. Decide",
    "Repair. TGD 908. Sent back: Brakes grinding. Late",
  ]);
  await fireEvent.press(view.getAllByRole("button")[2]);
  expect(onOpenTicket).toHaveBeenCalledWith("t1");
  await fireEvent.press(view.getAllByRole("button")[0]);
  expect(onOpenToCheck).toHaveBeenCalledTimes(1);
});

test("when only the chief's To check fails, one line offers Retry and the rest stays", async () => {
  const retry = jest.fn();
  const view = await render(
    <TodaySection
      rows={[]}
      plates={{}}
      repairs={{ today: { items: [], chief: null, error: null, chiefError: "Request failed", retry }, onOpenTicket: jest.fn(), onOpenToCheck: jest.fn() }}
    />,
  );
  await fireEvent.press(view.getByRole("button", { name: /To check didn't load\. Retry/ }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(view.queryByText("Nothing late or due today.")).toBeNull();
});
