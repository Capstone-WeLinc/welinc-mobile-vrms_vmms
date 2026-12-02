// VRMS spec 0035, AC-4: one refresh at a time for every system, shared asks, lost access per system.
const mockStore: Record<string, string> = {};
const mockSecureStore = {
  getItemAsync: jest.fn(async (key: string) => mockStore[key] ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockStore[key] = value; }),
  deleteItemAsync: jest.fn(async (key: string) => { delete mockStore[key]; }),
};
const mockAxiosPost = jest.fn();
const mockIsAxiosError = jest.fn((error: unknown) => Boolean((error as { isAxiosError?: boolean })?.isAxiosError));

jest.mock("axios", () => ({
  __esModule: true,
  isAxiosError: mockIsAxiosError,
  default: { post: mockAxiosPost, isAxiosError: mockIsAxiosError },
}));
jest.mock("expo-secure-store", () => mockSecureStore);

// eslint-disable-next-line @typescript-eslint/no-require-imports
const refresh = require("../../services/mobileAuthRefresh");

const BASE = "https://api.example.test";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function formOf(call: unknown[]): URLSearchParams {
  return new URLSearchParams(call[1] as string);
}

beforeEach(() => {
  for (const key of Object.keys(mockStore)) delete mockStore[key];
  mockStore.vmms_refresh_token = "refresh-0";
  mockAxiosPost.mockReset();
});

test("refreshes for two systems run one at a time, each with the newest refresh token", async () => {
  const first = deferred<unknown>();
  mockAxiosPost
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(async () => ({ data: { access_token: "vrms-1", refresh_token: "refresh-2" } }));

  const vmms = refresh.refreshAccessTokenFor(BASE, "VMMS");
  const vrms = refresh.refreshAccessTokenFor(BASE, "VRMS");
  await new Promise<void>((r) => setImmediate(r));
  expect(mockAxiosPost).toHaveBeenCalledTimes(1);

  first.resolve({ data: { access_token: "vmms-1", refresh_token: "refresh-1" } });
  await expect(vmms).resolves.toBe("vmms-1");
  await expect(vrms).resolves.toBe("vrms-1");

  expect(formOf(mockAxiosPost.mock.calls[0]).get("audience")).toBe("VMMS");
  expect(formOf(mockAxiosPost.mock.calls[0]).get("refresh_token")).toBe("refresh-0");
  expect(formOf(mockAxiosPost.mock.calls[1]).get("audience")).toBe("VRMS");
  expect(formOf(mockAxiosPost.mock.calls[1]).get("refresh_token")).toBe("refresh-1");
  expect(mockStore.vmms_access_token).toBe("vmms-1");
  expect(mockStore.vrms_access_token).toBe("vrms-1");
  expect(mockStore.vmms_refresh_token).toBe("refresh-2");
});

test("two asks for the same system share one refresh", async () => {
  mockAxiosPost.mockResolvedValue({ data: { access_token: "vrms-1", refresh_token: "refresh-1" } });
  const [a, b] = await Promise.all([
    refresh.refreshAccessTokenFor(BASE, "VRMS"),
    refresh.refreshAccessTokenFor(BASE, "VRMS"),
  ]);
  expect(a).toBe("vrms-1");
  expect(b).toBe("vrms-1");
  expect(mockAxiosPost).toHaveBeenCalledTimes(1);
});

test("a failed refresh does not block the next one in the queue", async () => {
  mockAxiosPost
    .mockRejectedValueOnce(new Error("network down"))
    .mockResolvedValueOnce({ data: { access_token: "vrms-1", refresh_token: "refresh-1" } });
  await expect(refresh.refreshAccessTokenFor(BASE, "VMMS")).rejects.toThrow("network down");
  await expect(refresh.refreshAccessTokenFor(BASE, "VRMS")).resolves.toBe("vrms-1");
});

test("403 NO_SYSTEM_ACCESS is a lost system, not an ended session", async () => {
  mockAxiosPost.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403, data: { code: "NO_SYSTEM_ACCESS" } } });
  const error = await refresh.refreshAccessTokenFor(BASE, "VRMS").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(refresh.SystemAccessLostError);
  expect(error.audience).toBe("VRMS");
  expect(error.code).toBe("NO_SYSTEM_ACCESS");
  expect(mockStore.vmms_refresh_token).toBe("refresh-0");
});

test("a 400 invalid_grant is not a lost system", async () => {
  const invalid = { isAxiosError: true, response: { status: 400, data: { error: "invalid_grant" } } };
  mockAxiosPost.mockRejectedValueOnce(invalid);
  await expect(refresh.refreshAccessTokenFor(BASE, "VRMS")).rejects.toBe(invalid);
});

test("the answer's audiences are stored, unknown systems left out", async () => {
  mockAxiosPost.mockResolvedValue({
    data: { access_token: "vrms-1", refresh_token: "refresh-1", user: { audiences: ["VRMS", "BMS"] } },
  });
  await refresh.refreshAccessTokenFor(BASE, "VRMS");
  expect(JSON.parse(mockStore.mobile_audiences)).toEqual(["VRMS"]);
});

test("parseAudiences keeps only an array of known systems", () => {
  expect(refresh.parseAudiences(undefined)).toBeNull();
  expect(refresh.parseAudiences("VRMS")).toBeNull();
  expect(refresh.parseAudiences(["VMMS", "VRMS", 3])).toEqual(["VMMS", "VRMS"]);
});

test("clearStoredSession removes both access tokens, the refresh token and the audiences", async () => {
  Object.assign(mockStore, { vmms_access_token: "a", vrms_access_token: "b", mobile_audiences: "[]" });
  await refresh.clearStoredSession();
  expect(mockStore).toEqual({});
});
