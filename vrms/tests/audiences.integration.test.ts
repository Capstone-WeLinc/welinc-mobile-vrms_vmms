// VRMS spec 0035, AC-1 to AC-4: tabs by audiences, the role line, and the stored audiences.
import {
  headerTitle,
  homeScreen,
  roleLabel,
  roleLine,
  visibleScreens,
} from "../logic/audiences";
import {
  loseAudience,
  readAudienceState,
  rememberGrant,
  subscribeAudiences,
} from "../../services/mobileAudiences";
import { refreshAccessTokenFor, SystemAccessLostError } from "../../services/mobileAuthRefresh";

// jest hoists the mocks above the imports
const mockStore: Record<string, string> = {};
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore[key] ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockStore[key] = value; }),
  deleteItemAsync: jest.fn(async (key: string) => { delete mockStore[key]; }),
}));
const mockAxiosPost = jest.fn();
jest.mock("axios", () => {
  const isAxiosError = (error: unknown) => Boolean((error as { isAxiosError?: boolean })?.isAxiosError);
  return { __esModule: true, isAxiosError, default: { post: (...args: unknown[]) => mockAxiosPost(...args), isAxiosError } };
});

beforeEach(() => {
  for (const key of Object.keys(mockStore)) delete mockStore[key];
  mockAxiosPost.mockReset();
});

describe("tabs by audiences", () => {
  test("both systems: five tabs in the fixed order, opening on Dashboard", () => {
    expect(visibleScreens(["VMMS", "VRMS"])).toEqual(["dashboard", "work-orders", "repairs", "notifications", "profile"]);
    expect(homeScreen(["VMMS", "VRMS"])).toBe("dashboard");
  });

  test("VRMS only: Repairs and the shared tabs, opening on Repairs", () => {
    expect(visibleScreens(["VRMS"])).toEqual(["repairs", "notifications", "profile"]);
    expect(homeScreen(["VRMS"])).toBe("repairs");
  });

  test("VMMS only: no Repairs tab", () => {
    expect(visibleScreens(["VMMS"])).toEqual(["dashboard", "work-orders", "notifications", "profile"]);
  });

  test("the header names the screen's system, WeLinc on the shared screens", () => {
    expect(headerTitle("work-orders")).toBe("VMMS");
    expect(headerTitle("repairs")).toBe("VRMS");
    expect(headerTitle("notifications")).toBe("WeLinc");
    expect(headerTitle("profile")).toBe("WeLinc");
  });
});

describe("the role line", () => {
  const roles = { VMMS: ["MECHANIC"], VRMS: ["MECHANIC", "CHIEF_MECHANIC"] };

  test("is the screen's system's role, the senior one first", () => {
    expect(roleLine("dashboard", ["VMMS", "VRMS"], roles)).toBe("Mechanic");
    expect(roleLine("repairs", ["VMMS", "VRMS"], roles)).toBe("Chief Mechanic");
  });

  test("on a shared screen it is the first held system's", () => {
    expect(roleLine("profile", ["VRMS"], roles)).toBe("Chief Mechanic");
  });

  test("is blank before a token for that system was signed", () => {
    expect(roleLine("repairs", ["VMMS", "VRMS"], { VMMS: ["MECHANIC"] })).toBe("");
  });

  test("labels a role code in words", () => {
    expect(roleLabel("CHIEF_MECHANIC")).toBe("Chief Mechanic");
  });
});

describe("stored audiences", () => {
  test("a session from before audiences existed reads as VMMS only", async () => {
    await expect(readAudienceState()).resolves.toEqual({ audiences: ["VMMS"], roles: {} });
  });

  test("a grant keeps the audiences and that system's roles only", async () => {
    await rememberGrant("VRMS", {
      audiences: ["VMMS", "VRMS"],
      roles: [{ role: "MECHANIC", system: "VRMS" }, { role: "ADMIN", system: "VMMS" }],
    });
    await rememberGrant("VMMS", { roles: [{ role: "CHIEF_MECHANIC", system: "VMMS" }] });
    await expect(readAudienceState()).resolves.toEqual({
      audiences: ["VMMS", "VRMS"],
      roles: { VRMS: ["MECHANIC"], VMMS: ["CHIEF_MECHANIC"] },
    });
  });

  test("losing a system drops it and its roles and tells the listeners", async () => {
    await rememberGrant("VRMS", { audiences: ["VMMS", "VRMS"], roles: [{ role: "MECHANIC", system: "VRMS" }] });
    const seen: unknown[] = [];
    const stop = subscribeAudiences((state, lost) => seen.push({ state, lost }));
    await loseAudience("VRMS");
    stop();
    expect(seen).toEqual([{ state: { audiences: ["VMMS"], roles: {} }, lost: "VRMS" }]);
  });

  test("a refresh refused for VMMS drops VMMS and keeps the session", async () => {
    Object.assign(mockStore, { vmms_refresh_token: "refresh-0", mobile_audiences: JSON.stringify(["VMMS", "VRMS"]) });
    mockAxiosPost.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403, data: { code: "APP_NOT_ALLOWED" } } });
    const error = await refreshAccessTokenFor("https://api.example.test", "VMMS").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SystemAccessLostError);
    expect(JSON.parse(mockStore.mobile_audiences)).toEqual(["VRMS"]);
    expect(mockStore.vmms_refresh_token).toBe("refresh-0");
  });

  test("a refresh answer keeps the roles of the system it was signed for", async () => {
    mockStore.vmms_refresh_token = "refresh-0";
    mockAxiosPost.mockResolvedValueOnce({
      data: {
        access_token: "vrms-1",
        refresh_token: "refresh-1",
        user: { audiences: ["VRMS"], roles: [{ role: "CHIEF_MECHANIC", system: "VRMS" }] },
      },
    });
    await refreshAccessTokenFor("https://api.example.test", "VRMS");
    await expect(readAudienceState()).resolves.toEqual({ audiences: ["VRMS"], roles: { VRMS: ["CHIEF_MECHANIC"] } });
  });
});
