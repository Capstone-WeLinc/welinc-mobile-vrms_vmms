import { formsAreFullScreen } from "../navigation/RootTabs";

test("every repairs form is registered in the ticket stacks and hides the tab bar", () => {
  expect(formsAreFullScreen()).toBe(true);
});
