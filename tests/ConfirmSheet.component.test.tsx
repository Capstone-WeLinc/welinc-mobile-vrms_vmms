import { fireEvent, render } from "@testing-library/react-native";

import { SignOutSheet } from "../components/SignOutSheet";

jest.mock("../vrms/ui/Sheet", () => {
  const React = jest.requireActual("react");
  const Sheet = React.forwardRef(function Sheet({ children }: { children: unknown }) {
    return React.createElement(React.Fragment, null, children);
  });
  return { Sheet };
});

test("Sign out uses the confirm sheet: the question, what unsent changes mean, the action and Cancel", async () => {
  const onSignOut = jest.fn();
  const onCancel = jest.fn();
  const view = await render(<SignOutSheet unsent={2} onSignOut={onSignOut} onCancel={onCancel} />);

  expect(view.getByText("Sign out?")).toBeTruthy();
  expect(view.getByText("2 changes haven't been sent. Signing out deletes them.")).toBeTruthy();
  await fireEvent.press(view.getByRole("button", { name: "Sign out" }));
  await fireEvent.press(view.getByRole("button", { name: "Cancel" }));
  expect(onSignOut).toHaveBeenCalledTimes(1);
  expect(onCancel).toHaveBeenCalledTimes(1);
});
