// VRMS spec 0035 child 0002: the picked boards' values (Phone-R8-K6 and siblings), one place for
// every redesigned Repairs screen. The suite design.md tokens stay in ../theme.ts.

export const ui = {
  page: '#f2f4f8',
  card: '#ffffff',
  ink: '#0f172a',
  inkSoft: '#334155',
  body: '#475569',
  muted: '#64748b',
  mutedStrong: '#5b6779',
  faint: '#94a3b8',
  hairline: '#eef0f5',
  tabLine: '#e3e7ee',
  chip: '#e6e9f1',
  soft: '#eef0f6',
  softPress: '#f5f6fa',
  navy: '#1a1f6e',
  navyDeep: '#0f1445',
  navyTint: '#e3e6f3',
  gold: '#e8b800',
  lateBg: '#fde8e6',
  lateFg: '#b42318',
  lateOnDark: '#ffb4ab',
  soonBg: '#fdf2d0',
  soonFg: '#7a4a00',
  backRow: '#fffbeb',
  backRing: '#f5dc8a',
  backIcon: '#fbe7a6',
  ok: '#166534',
  okBg: '#e7f6ec',
  // VMMS work orders only (screens/workOrderLook.ts); Repairs screens use the status groups below
  statusInfoBg: '#e8f1fe',
  statusInfoFg: '#175cd3',
  statusCautionBg: '#ffedd5',
  statusCautionFg: '#c2410c',
  statusErrorBg: '#fde8e6',
  statusErrorFg: '#b42318',
  // VRMS design.md, the five ticket status groups (web index.css --status-*)
  statusWaitingBg: '#fdf0d5',
  statusWaitingFg: '#8a3b0c',
  statusWorkingBg: '#eceefa',
  statusWorkingFg: '#1a1f6e',
  statusSignOffBg: '#f1edfd',
  statusSignOffFg: '#5b21b6',
  statusFinishedBg: '#e3f5ec',
  statusFinishedFg: '#05603a',
  statusStoppedBg: '#f1f3f6',
  statusStoppedFg: '#475569',
  // The web PriorityBadge: Critical solid red, High gold tint, Medium and Low neutral
  priorityCriticalBg: '#b42318',
  priorityCriticalFg: '#ffffff',
  priorityHighBg: '#faefc8',
  priorityHighFg: '#0f1445',
  priorityRoutineBg: '#f1f3f6',
  priorityRoutineFg: '#334155',
  skeleton: '#e8ebf1',
  skeletonHi: '#f3f5f9',
  ringTrack: '#e6e9f1',
  trackerIdle: '#d5dae4',
  warnDot: '#b7791f',
} as const;

export const radius = { card: 20, button: 16, pill: 999, tag: 6, field: 14 } as const;

export const type = {
  big: { fontSize: 32, fontWeight: '700' as const, letterSpacing: -0.8, lineHeight: 35 },
  h2: { fontSize: 15, fontWeight: '600' as const, color: ui.ink },
  body: { fontSize: 15, color: ui.ink },
  row: { fontSize: 14, color: ui.body },
  cap: { fontSize: 13, color: ui.muted },
  /** design.md "Plates": plain text, no box, semibold, never mono (mono is for money and codes). */
  plate: { fontWeight: '600' as const, fontSize: 14, letterSpacing: 0.4, color: ui.ink, fontVariant: ['tabular-nums'] as ('tabular-nums')[] },
} as const;

/** Web parity (lucide 16/20 px, stroke 2): the two icon sizes and one stroke. */
export const ICON = { md: 16, lg: 20, stroke: 2 } as const;

/** AC-40: every tap target is at least 48 dp. */
export const TOUCH = 48;
