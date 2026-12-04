import type { ErrorEvent } from "@sentry/react-native";

import { beforeBreadcrumb, createBeforeSend, roleTag } from "../services/monitoringFilters";

const mockSentry = { init: jest.fn(), setUser: jest.fn(), setTag: jest.fn(), captureException: jest.fn() };
jest.mock("@sentry/react-native", () => mockSentry);

const event = (fields: Partial<ErrorEvent> = {}): ErrorEvent => ({ type: undefined, ...fields });

function runMonitoringWith(dsn: string) {
  const previous = process.env.EXPO_PUBLIC_SENTRY_DSN;
  process.env.EXPO_PUBLIC_SENTRY_DSN = dsn;
  try {
    jest.isolateModules(() => {
      const monitoring = jest.requireActual<typeof import("../services/monitoring")>("../services/monitoring");
      monitoring.setMonitoringUser({ id: "u1", roles: [] });
      monitoring.reportRenderCrash(new Error("x"), null);
    });
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = previous;
  }
}

test("nothing starts and nothing is sent with a blank DSN", () => {
  runMonitoringWith("");
  for (const call of Object.values(mockSentry)) expect(call).not.toHaveBeenCalled();
  runMonitoringWith("https://key@o1.ingest.sentry.io/1");
  for (const call of Object.values(mockSentry)) expect(call).toHaveBeenCalledTimes(1);
});

test("an event keeps the user id and loses names, emails, tokens and link queries", () => {
  const sent = createBeforeSend()(
    event({
      user: { id: "u1", email: "ana@welinc.com", username: "Ana" },
      extra: { note: "Ana" },
      request: { url: "https://api.test/reset?code=123456" },
      contexts: { device: { name: "Ana's phone", model: "A54" } },
      exception: { values: [{ value: "ana@welinc.com Bearer abc https://files.test/a.jpg?sig=secret" }] },
    }),
    {},
  );
  expect(sent).toEqual({
    type: undefined,
    user: { id: "u1" },
    contexts: { device: { model: "A54" } },
    exception: { values: [{ value: "[email] Bearer [token] https://files.test/a.jpg" }] },
  });
});

test("API errors are not reported, and one app start sends at most the cap", () => {
  const beforeSend = createBeforeSend(1);
  expect(beforeSend(event(), { originalException: { isAxiosError: true } })).toBeNull();
  expect(beforeSend(event(), { originalException: new Error("x") })).not.toBeNull();
  expect(beforeSend(event(), { originalException: new Error("x") })).toBeNull();
});

test("breadcrumbs are API calls only, without the query", () => {
  expect(beforeBreadcrumb({ category: "console", message: "Ana" })).toBeNull();
  expect(
    beforeBreadcrumb({ category: "xhr", data: { method: "GET", url: "https://api.test/a?q=Ana", status_code: 200, body: "Ana" } })?.data,
  ).toEqual({ method: "GET", url: "https://api.test/a", status_code: 200 });
});

test("the role tag names each system's role", () => {
  expect(roleTag([{ system: "VRMS", role: "MECHANIC" }, { system: "VMMS", role: "CHIEF_MECHANIC" }])).toBe("VMMS:CHIEF_MECHANIC,VRMS:MECHANIC");
  expect(roleTag([])).toBeUndefined();
});
