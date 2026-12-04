import { fireEvent, render } from "@testing-library/react-native";
import { toast } from "sonner-native";

import { NotifyCard, notify } from "../components/notify";

const custom = toast.custom as unknown as jest.Mock;

beforeEach(() => {
  custom.mockClear();
  (toast.dismiss as jest.Mock).mockClear();
});

test("one call shows a light card toast with its own id, ok by default", () => {
  const id = notify({ title: "Work started" });
  expect(custom).toHaveBeenCalledTimes(1);
  const [card, options] = custom.mock.calls[0];
  expect(options).toEqual({ id, duration: undefined });
  expect(card.props).toEqual(expect.objectContaining({ kind: "ok", title: "Work started" }));
});

test("a progress toast stays until it is done, and the same id updates it in place", () => {
  notify({ kind: "progress", title: "Sending 1 of 3 photos", progress: 1 / 3, id: "upload" });
  notify({ kind: "progress", title: "Sending 3 of 3 photos", progress: 1, id: "upload" });
  expect(custom.mock.calls[0][1]).toEqual({ id: "upload", duration: Infinity });
  expect(custom.mock.calls[1][1]).toEqual({ id: "upload", duration: undefined });
});

test("the card reads its kind, title and second line, and its action closes it first", async () => {
  const onPress = jest.fn();
  const onDone = jest.fn();
  const screen = await render(
    <NotifyCard kind="err" title="Couldn't send the photo" sub="It's kept on this phone." action={{ label: "Retry", onPress }} onDone={onDone} />,
  );
  expect(screen.getByLabelText("Failed. Couldn't send the photo. It's kept on this phone.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onPress).toHaveBeenCalledTimes(1);
});
