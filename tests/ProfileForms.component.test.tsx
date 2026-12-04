import { fireEvent, render } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ChangePasswordScreen } from "../screens/ProfileForms";

jest.mock("../vrms/ui/Sheet", () => {
  const React = jest.requireActual("react");
  const { Text } = jest.requireActual("react-native");
  const Sheet = React.forwardRef(function Sheet({ title, children }: { title?: string; children?: unknown }, ref: unknown) {
    const [open, setOpen] = React.useState(false);
    React.useImperativeHandle(ref, () => ({ open: () => setOpen(true), close: () => setOpen(false) }));
    return open ? React.createElement(React.Fragment, null, title ? React.createElement(Text, null, title) : null, children) : null;
  });
  return { Sheet };
});

const Stack = createNativeStackNavigator();
const authService = { changeOwnPassword: jest.fn() };
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

test("Cancel asks before dropping a typed password", async () => {
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <NavigationContainer initialState={{ index: 1, routes: [{ name: "Home" }, { name: "Password" }] }}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home">{() => null}</Stack.Screen>
          <Stack.Screen name="Password">{() => <ChangePasswordScreen authService={authService} />}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>,
  );

  await fireEvent.changeText(view.getByLabelText(/^Current password/), "typed");
  await fireEvent.press(view.getByLabelText("Cancel"));
  expect(view.getByText("Discard what you typed?")).toBeTruthy();
});
