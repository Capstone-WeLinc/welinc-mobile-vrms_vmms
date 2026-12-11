import * as Sentry from "@sentry/react-native";

import { IGNORE_ERRORS, beforeBreadcrumb, createBeforeSend, roleTag } from "./monitoringFilters";

// VRMS spec 0025: errors only. With EXPO_PUBLIC_SENTRY_DSN blank nothing starts and nothing is sent.
// Don't wrap the app in Sentry.wrap: it records the labels of what people tap, names included.
const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;

// Runs on import (index.ts imports this first), so a crash while the app loads is reported too
if (DSN) {
  Sentry.init({
    dsn: DSN,
    // Only staging is hosted (VRMS spec 0008, AC-24)
    environment: __DEV__ ? "development" : "staging",
    initialScope: { tags: { system: "mobile" } },
    sendDefaultPii: false,
    enableAutoSessionTracking: false,
    maxBreadcrumbs: 20,
    ignoreErrors: IGNORE_ERRORS,
    beforeBreadcrumb,
    beforeSend: createBeforeSend(),
  });
}

/** The signed in person as an id and their role names, nothing else. */
export function setMonitoringUser(user: { id: string; roles: { role: string; system: string }[] } | null): void {
  if (!DSN) return;
  Sentry.setUser(user ? { id: user.id } : null);
  Sentry.setTag("role", user ? roleTag(user.roles) : undefined);
}

export function reportRenderCrash(error: unknown, componentStack: string | null | undefined): void {
  if (!DSN) return;
  Sentry.captureException(error, { contexts: { react: { componentStack: componentStack ?? "" } } });
}

/**
 * A failure the app recovered from but that should not stay silent (the offline photo fix): reported
 * as a warning with a short `where` tag, no request bodies. Dev builds log it too.
 */
export function reportHandled(error: unknown, where: string): void {
  if (__DEV__) console.warn(`[${where}]`, error);
  if (!DSN) return;
  Sentry.captureException(error, { level: "warning", tags: { where } });
}
