import type { Breadcrumb, ErrorEvent } from "@sentry/react-native";

// VRMS spec 0025, AC-6 and AC-9: which errors leave the phone and what they may carry.

/** No network or a cancelled call: the phone works offline, so these are not bugs. */
export const IGNORE_ERRORS = ["Network request failed", "Network Error", "AbortError"];

/** At most this many events leave one app start, so a crash loop can't use up the quota. */
export const EVENTS_PER_START = 10;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const BEARER = /\bBearer\s+[^\s"',;]+/gi;
/** Signed photo links and reset links carry their secret in the query. */
const QUERY = /(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g;

export function redact(text: string): string {
  return text.replace(QUERY, "$1").replace(BEARER, "Bearer [token]").replace(JWT, "[token]").replace(EMAIL, "[email]");
}

/** An answer from the API, a network failure or a cancelled call; the server reports its own failures. */
function isApiClientError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { isAxiosError?: unknown; name?: unknown; response?: { status?: unknown } };
  return (
    candidate.isAxiosError === true ||
    candidate.name === "CanceledError" ||
    candidate.name === "AbortError" ||
    typeof candidate.response?.status === "number"
  );
}

/** Only API calls are kept, as method, path and status. Native crash reports carry these too. */
export function beforeBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category !== "fetch" && crumb.category !== "xhr") return null;
  const { method, url, status_code } = crumb.data ?? {};
  return {
    type: crumb.type,
    category: crumb.category,
    level: crumb.level,
    timestamp: crumb.timestamp,
    data: { method, url: typeof url === "string" ? redact(url.split(/[?#]/)[0]) : undefined, status_code },
  };
}

export function createBeforeSend(cap = EVENTS_PER_START) {
  let sent = 0;
  return (event: ErrorEvent, hint: { originalException?: unknown }): ErrorEvent | null => {
    if (isApiClientError(hint.originalException) || sent >= cap) return null;
    sent += 1;
    delete event.request;
    delete event.extra;
    // The phone's own name is often its owner's
    if (event.contexts?.device) delete event.contexts.device.name;
    event.user = event.user?.id ? { id: event.user.id } : undefined;
    if (event.message) event.message = redact(event.message);
    for (const exception of event.exception?.values ?? []) {
      if (exception.value) exception.value = redact(exception.value);
    }
    for (const crumb of event.breadcrumbs ?? []) {
      if (crumb.message) crumb.message = redact(crumb.message);
    }
    return event;
  };
}

/** The `role` tag, for example "VMMS:MECHANIC,VRMS:MECHANIC". */
export function roleTag(roles: { role: string; system: string }[]): string | undefined {
  return roles.map((item) => `${item.system}:${item.role}`).sort().join(",") || undefined;
}
