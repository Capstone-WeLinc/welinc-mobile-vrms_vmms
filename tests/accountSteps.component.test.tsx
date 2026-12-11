// welinc-auth (defense build): a first sign in with a temporary password sets your own password,
// and deleting your own account needs your password and a confirm.
import { AxiosError, AxiosHeaders } from "axios";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { LoginScreen } from "../screens/LoginScreen";
import { DeleteAccountScreen } from "../screens/ProfileForms";
import { deleteAccountErrorText, setPasswordErrorText } from "../services/accountErrors";
import { AuthService, type AuthenticatedUser } from "../services/AuthService";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("../vrms/ui/Sheet", () => {
  const React = jest.requireActual("react");
  const Sheet = React.forwardRef(function Sheet({ children }: { children?: unknown }, ref: unknown) {
    const [open, setOpen] = React.useState(false);
    React.useImperativeHandle(ref, () => ({ open: () => setOpen(true), close: () => setOpen(false) }));
    return open ? React.createElement(React.Fragment, null, children) : null;
  });
  return { Sheet };
});

const Stack = createNativeStackNavigator();
const metrics = { frame: { x: 0, y: 0, width: 360, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
function inStack(screen: ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <NavigationContainer initialState={{ index: 1, routes: [{ name: "Home" }, { name: "Delete" }] }}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home">{() => null}</Stack.Screen>
          <Stack.Screen name="Delete">{() => screen}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

function authError(status: number, data: Record<string, unknown>): AxiosError {
  const headers = new AxiosHeaders();
  return new AxiosError("failed", "ERR_BAD_REQUEST", { headers }, null, { status, statusText: "", headers, config: { headers }, data });
}

const USER = { id: "u1", name: "Ana Cruz", email: "ana@welinc.com", contact: "", profilePicture: null, roles: [] } as unknown as AuthenticatedUser;

test("a temporary password leads to Set your password, then signs in with the new one", async () => {
  const authService = new AuthService("http://localhost:3000");
  jest.spyOn(authService, "login").mockResolvedValue({ status: "SET_PASSWORD_REQUIRED", email: "ana@welinc.com" });
  const setFirstPassword = jest.spyOn(authService, "setFirstPassword").mockResolvedValue(USER);
  const onAuthenticated = jest.fn();
  const view = await render(<LoginScreen authService={authService} onAuthenticated={onAuthenticated} onForgotPassword={jest.fn()} />);

  await fireEvent.changeText(view.getByPlaceholderText("you@welinc.com"), "ana@welinc.com");
  await fireEvent.changeText(view.getByLabelText("Password"), "K7PM-RX4Q-9TDA");
  await fireEvent.press(view.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(view.getByText("Set your password")).toBeTruthy());

  await fireEvent.changeText(view.getByLabelText("New password"), "Garage#2026");
  await fireEvent.changeText(view.getByLabelText("Confirm password"), "Garage#2026");
  await fireEvent.press(view.getByRole("button", { name: "Set password and sign in" }));
  await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(USER));
  expect(setFirstPassword).toHaveBeenCalledWith({ email: "ana@welinc.com", temporaryPassword: "K7PM-RX4Q-9TDA", newPassword: "Garage#2026" });
});

test("an expired temporary password goes back to sign in and says to ask the admin", async () => {
  const authService = new AuthService("http://localhost:3000");
  jest.spyOn(authService, "login").mockResolvedValue({ status: "SET_PASSWORD_REQUIRED", email: "ana@welinc.com" });
  jest.spyOn(authService, "setFirstPassword").mockRejectedValue(authError(400, { code: "CODE_EXPIRED" }));
  const view = await render(<LoginScreen authService={authService} onAuthenticated={jest.fn()} onForgotPassword={jest.fn()} />);
  await fireEvent.changeText(view.getByPlaceholderText("you@welinc.com"), "ana@welinc.com");
  await fireEvent.changeText(view.getByLabelText("Password"), "OLD-CODE");
  await fireEvent.press(view.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(view.getByText("Set your password")).toBeTruthy());
  await fireEvent.changeText(view.getByLabelText("New password"), "Garage#2026");
  await fireEvent.changeText(view.getByLabelText("Confirm password"), "Garage#2026");
  await fireEvent.press(view.getByRole("button", { name: "Set password and sign in" }));
  await waitFor(() => expect(view.getByText("That temporary password expired. Ask your admin for a new one.")).toBeTruthy());
  expect(view.queryByText("Set your password")).toBeNull();
});

test("the auth codes read as plain words", () => {
  expect(setPasswordErrorText(authError(400, { code: "WRONG_CODE", attemptsLeft: 2 }))).toBe("That temporary password is wrong. 2 tries left.");
  expect(deleteAccountErrorText(authError(400, { code: "WRONG_PASSWORD", attemptsLeft: 1 }))).toBe("That password is wrong. 1 try left.");
  expect(deleteAccountErrorText(authError(409, { code: "LAST_ADMIN" }))).toBe("You're the last admin of a system. Give another person the admin role first.");
  expect(deleteAccountErrorText(authError(403, { code: "ACCOUNT_LOCKED" }))).toMatch(/locked/);
  expect(deleteAccountErrorText(authError(429, {}))).toBe("Too many tries. Wait a minute, then try again.");
});

test("delete account: password, then the confirm names unsent changes, then the phone signs out", async () => {
  const deleteOwnAccount = jest.fn().mockResolvedValue({ deletedAt: "2026-12-11T10:00:00.000Z" });
  const onDeleted = jest.fn();
  const view = await render(inStack(<DeleteAccountScreen authService={{ deleteOwnAccount }} unsent={async () => 2} onDeleted={onDeleted} />));
  await fireEvent.changeText(view.getByLabelText("Your password"), "secret");
  await fireEvent.press(view.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(view.getByText(/2 Repairs changes on this phone haven't been sent/)).toBeTruthy());
  await fireEvent.press(view.getByRole("button", { name: "Delete my account" }));
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  expect(deleteOwnAccount).toHaveBeenCalledWith("secret");
});

test("delete account: a wrong password stays on the form with the reason", async () => {
  const deleteOwnAccount = jest.fn().mockRejectedValue(authError(400, { code: "WRONG_PASSWORD", attemptsLeft: 3 }));
  const onDeleted = jest.fn();
  const view = await render(inStack(<DeleteAccountScreen authService={{ deleteOwnAccount }} unsent={async () => 0} onDeleted={onDeleted} />));
  await fireEvent.changeText(view.getByLabelText("Your password"), "nope");
  await fireEvent.press(view.getByRole("button", { name: "Delete" }));
  await fireEvent.press(view.getByRole("button", { name: "Delete my account" }));
  await waitFor(() => expect(view.getByText("That password is wrong. 3 tries left.")).toBeTruthy());
  expect(onDeleted).not.toHaveBeenCalled();
});
