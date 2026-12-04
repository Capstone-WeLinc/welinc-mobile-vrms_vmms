import { fireEvent, render } from "@testing-library/react-native";
import { Text } from "react-native";
import { ErrorBoundary } from "../components/ErrorBoundary";

test("a screen that fails to draw shows a way on, and Try again draws it once it can", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  let broken = true;
  const Screen = () => {
    if (broken) throw new Error("boom");
    return <Text>Work order</Text>;
  };
  const onBack = jest.fn();
  const view = await render(<ErrorBoundary onBack={onBack}><Screen /></ErrorBoundary>);
  expect(view.getByText("This screen stopped working")).toBeTruthy();
  await fireEvent.press(view.getByText("Go back"));
  expect(onBack).toHaveBeenCalledTimes(1);
  broken = false;
  await fireEvent.press(view.getByText("Try again"));
  expect(view.getByText("Work order")).toBeTruthy();
});
