// VRMS spec 0035, AC-2: which systems' tabs show. Until welinc-auth sends `user.audiences`
// (suite spec 0003 AC-44), a VRMS role in the login answer stands in for it.
export function holdsVrms(
  user: { roles: { system: string }[]; audiences?: unknown } | null,
  lostVrms: boolean,
): boolean {
  if (!user || lostVrms) return false;
  if (Array.isArray(user.audiences)) return user.audiences.includes('VRMS');
  return user.roles.some((role) => role.system === 'VRMS');
}
