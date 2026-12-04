import { AxiosError, AxiosHeaders } from "axios";
import { getAuthErrorMessage } from "../services/AuthService";

// SEC2: no server address or status code on the sign in screens
const failed = (status?: number, data?: unknown, code?: string) => {
  const config = { headers: new AxiosHeaders() };
  const response = status ? { status, statusText: "", headers: {}, config, data } : undefined;
  return new AxiosError("Request failed", code, config, undefined, response);
};

test("a dropped connection and a timeout read the same, with no address", () => {
  expect(getAuthErrorMessage(failed(undefined, undefined, "ERR_NETWORK"))).toBe("Can't connect. Check your signal and try again.");
  expect(getAuthErrorMessage(failed(undefined, undefined, "ECONNABORTED"))).toBe("Can't connect. Check your signal and try again.");
});

test("a server fault says it is ours, with no status code", () => {
  expect(getAuthErrorMessage(failed(502, "<html>Bad gateway</html>"))).toBe("Something went wrong on our side. Try again in a minute.");
  expect(getAuthErrorMessage(failed(500, { message: "Internal server error" }))).toBe("Something went wrong on our side. Try again in a minute.");
});

test("a 4xx keeps the server's message, else the step's own fallback", () => {
  expect(getAuthErrorMessage(failed(401, { message: "Invalid email or password" }))).toBe("Invalid email or password");
  expect(getAuthErrorMessage(failed(400, { message: ["email must be an email"] }))).toBe("email must be an email");
  expect(getAuthErrorMessage(failed(404, {}), "Unable to reset the password.")).toBe("Unable to reset the password.");
});
