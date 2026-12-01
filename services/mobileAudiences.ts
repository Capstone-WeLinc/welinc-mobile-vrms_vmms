import * as SecureStore from 'expo-secure-store';

// VRMS spec 0035, AC-1 to AC-4: which systems this app shows (suite spec 0003 AC-44's
// `user.audiences`), and each system's roles from the last token signed for it.

export type MobileAudience = 'VMMS' | 'VRMS';
export type SystemRoles = Partial<Record<MobileAudience, string[]>>;
export type AudienceState = { audiences: MobileAudience[]; roles: SystemRoles };

export const AUDIENCES_KEY = 'mobile_audiences';
export const SYSTEM_ROLES_KEY = 'mobile_system_roles';

/** `user.audiences` as the app keeps it: known systems only, in the server's order. */
export function parseAudiences(value: unknown): MobileAudience[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is MobileAudience => item === 'VMMS' || item === 'VRMS');
}

function parseRoles(value: string | null): SystemRoles {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object') return {};
    const roles: SystemRoles = {};
    for (const system of ['VMMS', 'VRMS'] as const) {
      const codes = (parsed as Record<string, unknown>)[system];
      if (Array.isArray(codes)) roles[system] = codes.filter((c): c is string => typeof c === 'string');
    }
    return roles;
  } catch {
    return {};
  }
}

type Listener = (state: AudienceState, lost: MobileAudience | null) => void;
const listeners = new Set<Listener>();

/** Called with the new state after each grant answer and each lost system. */
export function subscribeAudiences(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function emit(lost: MobileAudience | null): Promise<AudienceState> {
  const state = await readAudienceState();
  for (const listener of listeners) listener(state, lost);
  return state;
}

/** The stored state. A session from before AC-44 has no audiences stored: it was VMMS only. */
export async function readAudienceState(): Promise<AudienceState> {
  const [audiencesJson, rolesJson] = await Promise.all([
    SecureStore.getItemAsync(AUDIENCES_KEY),
    SecureStore.getItemAsync(SYSTEM_ROLES_KEY),
  ]);
  let audiences: MobileAudience[] | null = null;
  try {
    audiences = audiencesJson ? parseAudiences(JSON.parse(audiencesJson)) : null;
  } catch {
    audiences = null;
  }
  return { audiences: audiences ?? ['VMMS'], roles: parseRoles(rolesJson) };
}

/**
 * Keep what a grant answer for `signedFor` says: its `audiences` (when sent) and the roles
 * held in `signedFor` (the answer's `user.roles`, which are that token's roles).
 */
export async function rememberGrant(
  signedFor: MobileAudience,
  user: { audiences?: unknown; roles?: unknown } | undefined,
): Promise<void> {
  const writes: Promise<void>[] = [];
  const audiences = parseAudiences(user?.audiences);
  if (audiences) writes.push(SecureStore.setItemAsync(AUDIENCES_KEY, JSON.stringify(audiences)));
  if (Array.isArray(user?.roles)) {
    const codes = user.roles.flatMap((item: unknown) => {
      const { role, system } = (item ?? {}) as { role?: unknown; system?: unknown };
      return system === signedFor && typeof role === 'string' ? [role] : [];
    });
    const roles = parseRoles(await SecureStore.getItemAsync(SYSTEM_ROLES_KEY));
    roles[signedFor] = codes;
    writes.push(SecureStore.setItemAsync(SYSTEM_ROLES_KEY, JSON.stringify(roles)));
  }
  if (writes.length === 0) return;
  await Promise.all(writes);
  await emit(null);
}

/** AC-4: a refresh for `audience` answered 403: drop it and its roles, keep the session. */
export async function loseAudience(audience: MobileAudience): Promise<AudienceState> {
  const state = await readAudienceState();
  const audiences = state.audiences.filter((item) => item !== audience);
  const roles = { ...state.roles };
  delete roles[audience];
  await Promise.all([
    SecureStore.setItemAsync(AUDIENCES_KEY, JSON.stringify(audiences)),
    SecureStore.setItemAsync(SYSTEM_ROLES_KEY, JSON.stringify(roles)),
  ]);
  return emit(audience);
}
