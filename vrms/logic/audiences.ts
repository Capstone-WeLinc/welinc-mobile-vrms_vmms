import type { MobileAudience, SystemRoles } from '../../services/mobileAudiences';

// VRMS spec 0035, AC-2 and AC-3: the tabs, the opening tab, the header title and the role
// line follow `audiences` (suite spec 0003 AC-44).

export type ScreenKey = 'dashboard' | 'work-orders' | 'repairs' | 'notifications' | 'profile';

/** The tabs in their fixed order: VMMS's two when held, Repairs when VRMS is, then the shared two. */
export function visibleScreens(audiences: readonly MobileAudience[]): ScreenKey[] {
  return [
    ...(audiences.includes('VMMS') ? (['dashboard', 'work-orders'] as const) : []),
    ...(audiences.includes('VRMS') ? (['repairs'] as const) : []),
    'notifications',
    'profile',
  ];
}

/** Dashboard when VMMS is held, else Repairs. */
export function homeScreen(audiences: readonly MobileAudience[]): ScreenKey {
  if (audiences.includes('VMMS')) return 'dashboard';
  if (audiences.includes('VRMS')) return 'repairs';
  return 'notifications';
}

/** The system a screen belongs to; the shared screens belong to none. */
export function screenSystem(screen: ScreenKey): MobileAudience | null {
  if (screen === 'dashboard' || screen === 'work-orders') return 'VMMS';
  if (screen === 'repairs') return 'VRMS';
  return null;
}

export function headerTitle(screen: ScreenKey): string {
  return screenSystem(screen) ?? 'WeLinc';
}

const ROLE_ORDER = ['CHIEF_MECHANIC', 'MECHANIC'];

/** `CHIEF_MECHANIC` reads "Chief Mechanic". */
export function roleLabel(code: string): string {
  return code
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * The role line under the name: the screen's system's role from the last token signed for it
 * (the first held system's on the shared screens), the senior one when several are held.
 * Blank until a token for that system has been signed.
 */
export function roleLine(
  screen: ScreenKey,
  audiences: readonly MobileAudience[],
  roles: SystemRoles,
): string {
  const system = screenSystem(screen) ?? audiences[0];
  const codes = system ? (roles[system] ?? []) : [];
  if (codes.length === 0) return '';
  const rank = (code: string) => {
    const at = ROLE_ORDER.indexOf(code);
    return at === -1 ? ROLE_ORDER.length : at;
  };
  return roleLabel([...codes].sort((a, b) => rank(a) - rank(b))[0]);
}
